import { afterEach, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../src/main/store'
import { Library } from '../src/main/library/store'
import { createAskTools } from '../src/main/library/agentTools'
import { runAgent, type AgentModel } from '../src/main/library/agent'
import { parseSearchQuery } from '../src/shared/searchQuery'
import { agentStepText } from '../src/shared/askAgent'

const stores: Store[] = []
afterEach(() => stores.splice(0).forEach(s => s.close()))
const stamp = (day: number, hour = 12, minute = 0) => new Date(2026, 10, day, hour, minute).getTime()
const now = stamp(25), question = 'What happened this week?'
const count: AgentModel['count'] = async texts => texts.map(t => Math.ceil(t.length / 4))
function rig(n: number, long = false) {
  const store = openStore(':memory:'); stores.push(store)
  const add = (title: string, at: number, text: string) => {
    const m = store.createMeeting({ title, startedAt: at, endedAt: at + 60000, attendees: [], state: 'done', eventId: null, app: null })
    store.setNotes(m.id, { enhanced: text }); return m.id
  }
  const ids = Array.from({ length: n }, (_, i) => add(`Workshop ${i}`, stamp(23 + i % 3), `Workshop ${i} approved a paper guide. ` + (long ? 'The team checked the draft. '.repeat(500) : '') + (i === 5 ? '\nQuestion from the meeting: What is the delivery checklist badge code?' : '')))
  const outside = [add('Sunday night', stamp(22, 23, 59), 'Do not include this.'), add('Next Monday', stamp(30, 0), 'Do not include this.')]
  const tools = createAskTools({ store, library: new Library(store.db), indexer: { ensure() {}, vectors: vi.fn() }, embedder: { ready: () => false, query: vi.fn() } }, { now, locale: 'en-GB' })
  return { store, ids, outside, tools }
}
const initial = (history: Parameters<AgentModel['turn']>[0]['history']) => JSON.parse((history.find(h => h.type === 'user') as { text: string }).text.split('<initial_sources>\n')[1].split('\n</initial_sources>')[0])
it.each([0, 3, 15])('counts all %i in-period meetings and excludes outside dates before the model sees them', async n => {
  const r = rig(n, n === 15)
  const turn = vi.fn<AgentModel['turn']>(async req => {
    expect(req.tools).toBeUndefined()
    const packed = initial(req.history)
    expect(packed.sources.map((s: { meeting_id: string }) => s.meeting_id).sort()).toEqual([...r.ids].sort())
    for (const id of r.outside) expect(JSON.stringify(req.history)).not.toContain(id)
    expect(JSON.stringify(req.history).lastIndexOf(question)).toBeGreaterThan(JSON.stringify(req.history).lastIndexOf('</initial_sources>'))
    expect((await count([JSON.stringify(req.history)]))[0] + req.maxTokens).toBeLessThan(16384)
    return { text: packed.sources.map((s: { n: number }) => `The paper guide was approved. [${s.n}]`).join('\n'), history: req.history, calls: [], read: 1, written: 1 }
  })
  const got = await runAgent({ tools: r.tools, model: { contextSize: 16384, count, turn }, question, history: [], now })
  expect(got.steps[0]).toMatchObject({ kind: 'found', count: n })
  expect(agentStepText(got.steps[0])).toContain(String(n))
  expect(got.rounds).toBe(0)
  if (!n) { expect(turn).not.toHaveBeenCalled(); expect(got.answer).toMatch(/no meetings.*Nov/); return }
  expect(turn).toHaveBeenCalledTimes(1)
  expect(got.sources.map(s => s.meetingId).sort()).toEqual([...r.ids].sort())
  expect(got.steps.filter(s => s.kind === 'summary')).toHaveLength(n)
  if (n === 15) {
    expect(got.steps).toContainEqual({ kind: 'shortened' })
    for (const s of got.sources) expect(s.excerpt).toContain('Text cut')
  }
})
it('keeps a quoted question as evidence while putting the real question last', async () => {
  const r = rig(6)
  await runAgent({ tools: r.tools, model: { contextSize: 32768, count, turn: async req => {
    const text = JSON.stringify(req.history)
    expect(text).toContain('delivery checklist badge code')
    expect(text.lastIndexOf(question)).toBeGreaterThan(text.lastIndexOf('delivery checklist badge code'))
    expect(req.tools).toBeUndefined()
    return { text: 'Six workshops approved a guide. [1]', history: req.history, calls: [], read: 1, written: 1 }
  } }, question, history: [], now })
})
it('explicitly asks for a shorter period if even minimum excerpts of every meeting cannot fit', async () => {
  const r = rig(100, true), turn = vi.fn()
  const got = await runAgent({ tools: r.tools, model: { contextSize: 8192, count, turn }, question, history: [], now })
  expect(got.answer).toBe('There are too many meetings in this period. Try a shorter period.')
  expect(got.steps[0]).toMatchObject({ count: 100 }); expect(got.sources).toEqual([])
  expect(turn).not.toHaveBeenCalled()
})
it('accounts explicitly for meetings with no summary', async () => {
  const r = rig(3)
  r.store.setNotes(r.ids[0], { enhanced: '' })
  await runAgent({ tools: r.tools, model: { contextSize: 16384, count, turn: async req => {
    const packed = initial(req.history)
    expect(packed.meetings_without_summaries.map((m: { id: string }) => m.id)).toEqual([r.ids[0]])
    expect(packed.sources).toHaveLength(2); expect(packed.note).toContain('coverage is incomplete')
    return { text: 'Two guides were reviewed. One meeting has no summary. [1]', history: req.history, calls: [], read: 1, written: 1 }
  } }, question, history: [], now })
  for (const id of r.ids) r.store.setNotes(id, { enhanced: '' })
  const turn = vi.fn()
  expect((await runAgent({ tools: r.tools, model: { contextSize: 16384, count, turn }, question, history: [], now })).answer).toBe('These meetings do not have summaries yet.')
  expect(turn).not.toHaveBeenCalled()
})
it.each(['en-GB', 'en-US'])('uses local week boundaries from %s including Sunday night and Monday morning', locale => {
  for (const at of [stamp(22, 23, 59), stamp(23, 0)]) {
    const date = parseSearchQuery(question, { now: new Date(at), locale, since: true }).date!
    const start = locale === 'en-US' ? stamp(22, 0) : at === stamp(23, 0) ? stamp(23, 0) : stamp(16, 0)
    expect(date.start).toBe(start)
    expect(date.end).toBe(new Date(new Date(start).getFullYear(), new Date(start).getMonth(), new Date(start).getDate() + 7).getTime())
  }
})
it.each([
  ['What happened last week?', stamp(16, 0), stamp(23, 0)],
  ['What happened today?', stamp(25, 0), stamp(26, 0)],
  ['What happened yesterday?', stamp(24, 0), stamp(25, 0)],
  ['What happened since Monday?', stamp(23, 0), stamp(26, 0)],
  ['What happened in November?', stamp(1, 0), new Date(2026, 11, 1).getTime()],
])('resolves %s without a model', (text, start, end) => {
  expect(parseSearchQuery(text, { now: new Date(now), locale: 'en-GB', since: true }).date).toEqual({ start, end })
})

it('keeps an explicitly named meeting inside the period without matching date words as titles', () => {
  const r = rig(3)
  r.store.updateMeeting(r.ids[0], { title: 'Standup' })
  r.store.updateMeeting(r.ids[1], { title: 'This week' })
  expect(r.tools.headStart('Recap Standup this week').meetings?.map(m => m.id)).toEqual([r.ids[0]])
  expect(r.tools.headStart('What happened this week?').meetings).toHaveLength(3)
})

it('still searches the transcript when a dated recap asks what a named person said', async () => {
  const r = rig(1)
  r.store.updateMeeting(r.ids[0], { attendees: [{ name: 'Mina', email: null }] })
  r.store.addSegments([{ meetingId: r.ids[0], track: 'them', speaker: 'Mina', text: 'Print the guide in blue.', startMs: 1000, endMs: 2000 }])
  let turns = 0
  const got = await runAgent({ tools: r.tools, model: { contextSize: 16384, count, turn: async req => {
    if (!turns++) {
      expect(req.requireSearch).toBe(true)
      return { text: '', history: req.history, calls: [{ name: 'get_transcript', args: { meeting_id: r.ids[0], from_ms: 0, to_ms: 3000 } }], read: 1, written: 1 }
    }
    expect(JSON.stringify(req.history)).toContain('Print the guide in blue.')
    return { text: 'Mina asked for blue printing. [2]', history: req.history, calls: [], read: 1, written: 1 }
  } }, question: 'Summarize what Mina said this week', history: [], now })
  expect(got.rounds).toBe(1)
})
