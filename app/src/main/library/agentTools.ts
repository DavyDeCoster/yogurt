import type { ChatModelFunctions } from 'node-llama-cpp'
import type { Store } from '../store'
import type { Library } from './store'
import type { Indexer } from './indexer'
import type { Embedder } from './embedder'
import { wordsOf, type Item } from './retrieve'
import { parseSearchQuery } from '../../shared/searchQuery'
import { questionKind } from './kind'
import { parseFilters } from './filters'
import { meetingWords, respell } from '../vocab'
import type { AgentMeeting, AgentStep } from '../../shared/askAgent'

const string = { type: 'string', minLength: 1, maxLength: 400 } as const
const optionalString = { oneOf: [string, { type: 'null' }] } as const
const ids = { type: 'array', items: { type: 'string', minLength: 1, maxLength: 80 }, minItems: 1, maxItems: 40 } as const
// Reads never need approval. Future write definitions must carry needsApproval: true outside the model's arguments.
// The dispatcher must pause for approval of the exact proposed change, then apply only that change and offer Undo.
export const askTools = {
  find_meetings: { description: 'Find meetings by title words, date range, person or folder name or id. Dates are YYYY-MM-DD, from inclusive and to exclusive. Use null for unused filters.', params: { type: 'object', properties: { title: optionalString, from: optionalString, to: optionalString, person: optionalString, folder: optionalString }, required: [] } },
  search_words: { description: 'Search words in titles, summaries and transcripts. Null meeting_ids inherits the question or previous meeting context. Explicit IDs can select other meetings within the selected folder or meeting context.', params: { type: 'object', properties: { words: string, meeting_ids: { oneOf: [ids, { type: 'null' }] } }, required: ['words'] } },
  search_meaning: { description: 'Find transcript snippets related to a question by meaning. Null meeting_ids inherits the question or previous meeting context. Explicit IDs can select other meetings within the selected folder or meeting context.', params: { type: 'object', properties: { question: string, meeting_ids: { oneOf: [ids, { type: 'null' }] } }, required: ['question'] } },
  get_summary: { description: 'Read a meeting summary as a numbered source.', params: { type: 'object', properties: { meeting_id: string }, required: ['meeting_id'] } },
  get_transcript: { description: 'Read a transcript window. from_ms and to_ms are milliseconds from the start, at most 300000 ms apart.', params: { type: 'object', properties: { meeting_id: string, from_ms: { type: 'number' }, to_ms: { type: 'number' } }, required: ['meeting_id', 'from_ms', 'to_ms'] } },
} as const satisfies ChatModelFunctions

export const titleMatch = (question: string, title: string): boolean => {
  const words = title.trim().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return !!words.length && new RegExp(`(?<![\\p{L}\\p{N}])${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'iu').test(question)
}

type Deps = { store: Pick<Store, 'meeting' | 'notes' | 'segments' | 'segmentHits' | 'search' | 'folders' | 'folderMeetingIds'>; library: Library; indexer: Pick<Indexer, 'ensure' | 'vectors'>; embedder: Pick<Embedder, 'ready' | 'query'> }
export class ReadArgumentError extends Error {}
export type ReadSelection = { selection: 'explicit' | 'inherited' | 'scope' | 'library'; effectiveMeetingIds: string[]; effectiveMeetingCount: number; selectionCut: boolean }
export type ToolResult = { period?: { from: number; to: number; recap: boolean }; target?: AgentMeeting; people?: string[]; clarification?: { title: string; dates: number[] } | { unresolved: true }; unavailable?: boolean; searchIds?: string[]; followed?: boolean; needsTranscript?: boolean; items: Item[]; meetings?: Array<{ id: string; title: string; date: string; people: string[] }>; note?: string; step: AgentStep }

export function createAskTools(d: Deps, o: { now: number; scope?: string[]; locale?: string }) {
  const available = () => d.library.finished(!!o.scope).filter(m => (!o.scope || o.scope.includes(m.id)) && !d.store.meeting(m.id)?.transcriptionDeferred)
  const people = () => new Map(d.library.people().map(p => [p.meetingId, p.people]))
  const summary = (id: string): Item[] => {
    const m = d.store.meeting(id)!, notes = d.store.notes(id)
    const text = (notes.enhanced?.trim() || notes.mine.trim()).replace(/<\/?mine>/g, '')
    return text ? [{ meetingId: id, title: m.title, startedAt: m.startedAt, atMs: null, text: respell(text, meetingWords(m)) }] : []
  }
  return {
    headStart(question: string, follow?: string[], previousQuestion?: string): ToolResult {
      let meetings = available()
      const who = people(), names = (m: typeof meetings[number]) => [...m.attendees, ...(who.get(m.id) ?? [])]
      const filters = parseFilters(question, { now: o.now, names: meetings.flatMap(names) })
      const dated = parseSearchQuery(question, { now: new Date(o.now), locale: o.locale, language: 'en', since: true })
      if (dated.date) { filters.from = dated.date.start; filters.to = dated.date.end; filters.rest = dated.text }
      const period = filters.from !== undefined ? { from: filters.from, to: filters.to!, recap: /\b(?:what happened|summari[sz]e|recap|overview|catch me up|sum up)\b/i.test(question) && !/\b(?:about|regarding|on the topic)\b/i.test(filters.rest) } : undefined
      // Match a full title or a distinctive title word, never a substring inside a word.
      const titleWords = (title: string) => title.split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !/^(meeting|call|review|weekly|customer|session)$/i.test(w))
      const titleQuestion = period ? filters.rest : question
      const titled = meetings.filter(m => titleMatch(titleQuestion, m.title) || titleWords(m.title).some(w => !filters.people.some(p => titleMatch(p, w)) && titleMatch(titleQuestion, w)))
      if (titled.length) meetings = titled
      if (filters.from !== undefined) meetings = meetings.filter(m => m.startedAt >= filters.from! && m.startedAt < filters.to!)
      if (filters.people.length) meetings = meetings.filter(m => filters.people.every(p => names(m).includes(p)))
      let followed = false
      if (!titled.length && filters.from === undefined && !filters.people.length) {
        const prior = follow?.length ? follow : previousQuestion ? this.headStart(previousQuestion).meetings?.map(m => m.id) : undefined
        if (prior?.length) { meetings = meetings.filter(m => prior.includes(m.id)); followed = true }
        else if (!o.scope) meetings = []
      }
      // A singular recap needs one dated meeting; gathering across meetings remains a different request.
      const singular = questionKind(question, filters) === 'overview' && !/\b(all|every|each|across|compare|changed?|changes|between)\b/i.test(question)
      // Like date/intent parsing, generic recap phrases are English; a specific topic must still search.
      const subject = wordsOf(question).filter(w => !/^(happened|summarize|summarise|recap|overview|sum|catch)$/.test(w))
      if (singular && !titled.length && filters.from === undefined && !filters.people.length && !followed && !subject.length && (!o.scope || meetings.length > 1)) {
        return { items: [], clarification: { unresolved: true }, step: { kind: 'found', count: meetings.length } }
      }
      if (titled.length && filters.from === undefined && singular && meetings.length > 1) {
        const prior = follow?.length === 1 ? meetings.find(m => m.id === follow[0]) : undefined
        if (prior) { meetings = [prior]; followed = true }
        else if (new Set(meetings.map(m => m.title.toLocaleLowerCase())).size === 1 && new Set(meetings.map(m => new Date(m.startedAt).toDateString())).size > 1) {
          return { items: [], clarification: { title: meetings[0].title, dates: [...new Set(meetings.map(m => m.startedAt))] }, step: { kind: 'found', count: meetings.length } }
        }
      }
      // A person's other meetings are not evidence for the requested topic.
      const nameWords = new Set(filters.people.flatMap(wordsOf))
      const topic = wordsOf(filters.rest).filter(w => !nameWords.has(w))
      if (!period && filters.people.length && topic.length) {
        const hits = new Set(d.store.search(topic.join(' '), Infinity, undefined, { now: new Date(o.now) }).map(h => h.meetingId))
        const relevant = meetings.filter(m => hits.has(m.id))
        if (relevant.length) meetings = relevant
      }
      const searchIds = titled.length || filters.from !== undefined || filters.people.length || followed ? meetings.map(m => m.id) : undefined
      // shortcut: speaker phrases are English, expand alongside parseFilters when localized question parsing is added.
      const needsTranscript = filters.people.length > 0 && /\b(say|said|says|tell|told)\b/i.test(question)
      const total = meetings.length
      if (!period) meetings = meetings.slice(0, 12)
      const note = [filters.from !== undefined ? `The requested date range is ${new Date(filters.from).toLocaleDateString('en-US')} through ${new Date(filters.to!).toLocaleDateString('en-US')}, end exclusive.` : '', total > meetings.length ? 'Meeting list cut to the newest 12 meetings.' : ''].filter(Boolean).join(' ')
      return { ...(period ? { period } : {}), people: filters.people, searchIds, followed, needsTranscript, items: meetings.flatMap(m => summary(m.id)), meetings: meetings.map(m => ({ id: m.id, title: m.title, date: new Date(m.startedAt).toISOString(), people: names(m) })), step: { kind: 'found', count: total, ...(period ? { period } : {}) }, ...(note ? { note } : {}) }
    },
    async call(name: string, raw: unknown, context?: { meetingIds?: string[]; previousQuestion?: string; people?: string[]; onSelection?: (selection: ReadSelection) => void }): Promise<ToolResult> {
      if (!Object.hasOwn(askTools, name)) throw new ReadArgumentError('Unknown read tool')
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ReadArgumentError('Arguments must be an object')
      const a = raw as Record<string, unknown>
      const schema = askTools[name as keyof typeof askTools].params
      if (Object.keys(a).some(k => !Object.hasOwn(schema.properties, k))) throw new ReadArgumentError('Unknown argument')
      const text = (key: string, required = false) => {
        const v = a[key]
        if (v == null && !required) return undefined
        if (typeof v !== 'string' || !v.trim() || v.length > 400) throw new ReadArgumentError(`Invalid ${key}. Use ${required ? 'a nonempty string' : 'null for an unused filter or a nonempty string'}, at most 400 characters.`)
        return v.trim()
      }
      let meetings = available()
      if (a.meeting_ids != null) {
        if (!Array.isArray(a.meeting_ids) || !a.meeting_ids.length || a.meeting_ids.length > 40 || a.meeting_ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 80)) throw new ReadArgumentError('Invalid meeting_ids. Use null to inherit context or 1 to 40 nonempty meeting IDs. An empty array does not search any meetings.')
        if (a.meeting_ids.some(id => !meetings.some(m => m.id === id))) throw new ReadArgumentError('Invalid meeting_ids. Use null to inherit context or IDs returned by find_meetings in this context.')
        meetings = meetings.filter(m => (a.meeting_ids as string[]).includes(m.id))
      }
      if ((name === 'search_words' || name === 'search_meaning') && a.meeting_ids == null && context?.meetingIds) meetings = meetings.filter(m => context.meetingIds!.includes(m.id))
      const selection = (chosen = meetings.map(m => m.id)) => context?.onSelection?.({ selection: a.meeting_ids != null || a.meeting_id != null ? 'explicit' : name !== 'find_meetings' && context?.meetingIds !== undefined ? 'inherited' : o.scope !== undefined ? 'scope' : 'library', effectiveMeetingIds: chosen.slice(0, 100), effectiveMeetingCount: chosen.length, selectionCut: chosen.length > 100 })
      const within = new Map(meetings.map(m => [m.id, m]))
      const one = () => { const id = text('meeting_id', true)!; if (!within.has(id)) throw new ReadArgumentError('Meeting unavailable in this context'); selection([id]); return id }
      if (name === 'find_meetings') {
        const title = text('title'), person = text('person'), folder = text('folder'), who = people()
        if (folder) {
          const f = d.store.folders().find(f => f.id === folder || f.name.toLowerCase() === folder.toLowerCase())
          const members = new Set(f ? d.store.folderMeetingIds(f.id) : [])
          meetings = meetings.filter(m => members.has(m.id))
        }
        if (a.from && a.to && String(a.from) >= String(a.to)) throw new ReadArgumentError('Date range must end after it starts')
        for (const key of ['from', 'to'] as const) {
          const v = text(key)
          if (!v) continue
          if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) throw new ReadArgumentError(`Invalid ${key}. Use null or a valid YYYY-MM-DD date.`)
          const stamp = new Date(`${v}T00:00:00`).getTime()
          meetings = meetings.filter(m => key === 'from' ? m.startedAt >= stamp : m.startedAt < stamp)
        }
        if (title) meetings = meetings.filter(m => titleMatch(m.title, title))
        if (person) meetings = meetings.filter(m => [...m.attendees, ...(who.get(m.id) ?? [])].some(p => titleMatch(p, person)))
        selection()
        return { items: [], meetings: meetings.slice(0, 20).map(m => ({ id: m.id, title: m.title, date: new Date(m.startedAt).toISOString(), people: [...new Set([...m.attendees, ...(who.get(m.id) ?? [])])] })), step: { kind: 'found', count: meetings.length }, ...(meetings.length > 20 ? { note: 'Meeting list cut to 20 results.' } : {}) }
      }
      if (name === 'get_summary') {
        const id = one()
        return { target: { meetingId: id, title: within.get(id)!.title, startedAt: within.get(id)!.startedAt }, items: summary(id), step: { kind: 'summary', title: within.get(id)!.title } }
      }
      if (name === 'get_transcript') {
        const id = one(), from = a.from_ms, to = a.to_ms
        if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to - from > 300000) throw new ReadArgumentError('Use a transcript window of at most 300000 ms')
        const m = d.store.meeting(id)!
        const lines = d.store.segments(id).filter(s => s.startMs >= from && s.startMs < to)
        return { target: { meetingId: id, title: m.title, startedAt: m.startedAt }, items: lines.length ? [{ meetingId: id, title: m.title, startedAt: m.startedAt, atMs: lines[0].startMs, text: lines.map(s => `${s.startMs}ms ${s.track === 'me' ? 'You' : s.speaker || 'Them'}: ${respell(s.text, meetingWords(m))}`).join('\n'), transcriptRange: { startMs: from, endMs: to } }] : [], step: { kind: 'transcript', title: m.title }, note: `Only the ${from} to ${to} ms window is included.` }
      }
      const query = text(name === 'search_words' ? 'words' : 'question', true)!
      const who = people()
      const named = parseFilters(query, { now: o.now, names: meetings.flatMap(m => [...m.attendees, ...(who.get(m.id) ?? [])]) }).people
      const speakers = [...new Set([...(context?.people ?? []), ...named])]
      const nameWords = new Set(speakers.flatMap(wordsOf))
      const topic = speakers.length ? wordsOf(query).filter(w => !nameWords.has(w)).join(' ') : query
      selection()
      if (name === 'search_words') {
        // Reuse meeting search, then select the named speaker's own lines rather than another attendee's words.
        const hits = speakers.length && !topic ? meetings.map(m => ({ meetingId: m.id, snippet: '' })) : d.store.search(topic, Infinity, undefined, { now: new Date(o.now) }).filter(h => within.has(h.meetingId))
        const items: Item[] = []
        for (const h of hits) {
          const m = within.get(h.meetingId)!, hitIds = new Set(d.store.segmentHits(m.id, topic, speakers.length ? 12 : 1, speakers))
          const lines = d.store.segments(m.id).filter(s => hitIds.has(s.id))
          for (const line of lines) items.push({ meetingId: m.id, title: m.title, startedAt: m.startedAt, atMs: line.startMs, text: `${line.track === 'me' ? 'You' : line.speaker || 'Them'}: ${line.text}` })
          if (!lines.length && !speakers.length) items.push({ meetingId: m.id, title: m.title, startedAt: m.startedAt, atMs: null, text: h.snippet || summary(m.id)[0]?.text || m.title })
          if (items.length >= 12) break
        }
        const kept = items.slice(0, 12)
        return { items: kept, step: { kind: 'words', query, count: new Set(kept.map(i => i.meetingId)).size }, note: 'At most 12 matching snippets are included.' }
      }
      if (!d.embedder.ready()) return { unavailable: true, items: [], step: { kind: 'meaning', query, count: 0 }, note: 'Meaning search is unavailable. Use search_words.' }
      const meetingIds = meetings.map(m => m.id)
      d.indexer.ensure(meetingIds)
      const vector = await d.embedder.query(context?.previousQuestion ? `${context.previousQuestion}\n${query}` : query)
      const chunks = vector ? d.library.chunks(d.indexer.vectors().top(vector, 12, new Set(meetingIds))) : []
      const items = chunks.filter(c => within.has(c.meetingId)).flatMap((c): Item[] => {
        const m = within.get(c.meetingId)!
        const lines = speakers.length ? d.store.segments(m.id).filter(s => s.startMs >= c.startMs && s.startMs < c.endMs && s.speaker !== null && speakers.includes(s.speaker)) : []
        if (speakers.length && !lines.length) return []
        return [{ meetingId: m.id, title: m.title, startedAt: m.startedAt, atMs: lines[0]?.startMs ?? c.startMs, text: speakers.length ? lines.map(s => `${s.speaker}: ${s.text}`).join('\n') : c.text, transcriptRange: { startMs: c.startMs, endMs: c.endMs } }]
      })
      return { items, step: { kind: 'meaning', query, count: new Set(items.map(c => c.meetingId)).size }, note: 'At most 12 transcript snippets are included.' }
    },
  }
}
export type AskTools = ReturnType<typeof createAskTools>
