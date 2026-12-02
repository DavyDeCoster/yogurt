import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type Store } from '../src/main/store'
import { Library } from '../src/main/library/store'
import { createEmbedder } from '../src/main/library/embedder'
import { createIndexer } from '../src/main/library/indexer'
import { hookConversations } from '../src/main/library/conversations'
import { libraryHead } from '../src/main/library/prompt'
import { createQueue } from '../src/main/notes/queue'
import { FakeEngine } from '../src/main/notes/fake'
import type { Llm } from '../src/main/notes/enhance'
import type { ConversationView } from '../src/shared/types'

const dirs: string[] = []
const stores: Store[] = []
afterEach(() => {
  stores.splice(0).forEach((s) => s.close())
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})

const now = new Date(2026, 10, 4, 15, 30).getTime()

async function rig(o: { llm?: Partial<Llm>; queue?: ReturnType<typeof createQueue>; waitsForModel?: () => boolean; warmAllowed?: () => boolean } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'yogurt-conversations-'))
  dirs.push(d)
  const store = openStore(join(d, 'yogurt.db'))
  stores.push(store)
  const library = new Library(store.db)
  const engine = new FakeEngine()
  const embedder = createEmbedder({ engine, modelPath: () => '/m/e.gguf', id: 'fake', dims: 768 })
  const queue = o.queue ?? createQueue({ recording: () => false, smallMac: false })
  const indexer = createIndexer({ store, library, embedder, queue })
  const m = store.createMeeting({ title: 'Pricing call', startedAt: now - 86_400_000, endedAt: now, eventId: null, app: null, attendees: [{ name: 'Tarun Shah', email: null }], state: 'done' })
  store.addSegments([{ meetingId: m.id, track: 'them', startMs: 724_000, endMs: 730_000, text: 'Twenty dollars a seat is our price.', speaker: 'Tarun Shah' }])
  await indexer.schedule()
  const prompts: string[] = []
  const read: string[] = []
  const llm: Llm = {
    readAhead: async (text) => { read.push(text) },
    contextSize: 32_768, count: async (t) => t.map((x) => Math.ceil(x.length / 4)),
    chat: async (prompt, onToken) => { prompts.push(prompt); for (const w of ['It is ', '**twenty dollars** ', 'a seat [1].']) onToken(w); return 'It is **twenty dollars** a seat [1].' },
    ...o.llm,
  }
  const views: ConversationView[] = []
  const lists: unknown[] = []
  const deps = { betaEnabled: () => true, store, library, indexer, embedder, queue, model: { llm: async () => llm }, send: (v: ConversationView) => { views.push(v) }, sendList: (l: unknown) => { lists.push(l) }, waitsForMeeting: () => false, waitsForModel: o.waitsForModel ?? (() => false), warmAllowed: o.warmAllowed, now: () => now }
  const chats = hookConversations(deps)
  return { store, library, chats, prompts, read, views, lists, meeting: m, deps, file: join(d, 'yogurt.db') }
}

describe('conversations across meetings', () => {
  it('keeps a question about a deferred recording as a draft until its transcript is ready', async () => {
    const t = await rig()
    const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
    const question = 'What did Tarun say?'
    t.chats.draft(id, question)
    for (const state of ['recording', 'stopped'] as const) {
      t.store.updateMeeting(t.meeting.id, { state, transcriptionDeferred: true, transcriptionPending: true })
      t.chats.warm(id)
      expect(t.chats.ask(id, question).waitsForTranscript).toBe(true)
      expect(t.chats.view(id)).toMatchObject({ draft: question, turns: [], waitsForTranscript: true })
      expect(t.read).toHaveLength(0)
      expect(t.prompts).toHaveLength(0)
    }
    t.store.updateMeeting(t.meeting.id, { transcriptionDeferred: false, transcriptionPending: false })
    await t.chats.ask(id, question).done
    expect(t.chats.view(id)?.turns[0]?.status).toBe('done')
  })

  it('a first question starts a conversation named after it; the answer streams in with its sources and is saved', async () => {
    const t = await rig()
    const { id, done } = t.chats.ask(null, '  What did Tarun say about the price?  ')
    expect(t.chats.list().map((c) => c.title)).toEqual(['What did Tarun say about the price?'])
    await done
    const v = t.chats.view(id)!
    expect(v.turns).toEqual([expect.objectContaining({ question: 'What did Tarun say about the price?', answer: 'It is **twenty dollars** a seat [1].', status: 'done' })])
    expect(v.turns[0].sources).toEqual([{ n: 1, meetingId: t.meeting.id, title: 'Pricing call', startedAt: t.meeting.startedAt, atMs: 724_000, excerpt: expect.stringContaining('Twenty dollars a seat is our price.'),
      transcript: { speakers: ['Tarun Shah'], lines: [{ text: 'Twenty dollars a seat is our price.', track: 'them', speaker: 'Tarun Shah', startMs: 724_000 }] } }])
    expect(t.views.some((x) => x.turns[0]?.status === 'answering' && x.turns[0].sources[0]?.excerpt?.includes('Twenty dollars a seat'))).toBe(true)
    expect(t.prompts[0].startsWith(libraryHead)).toBe(true)
    expect(t.prompts[0]).toContain('Tarun Shah: Twenty dollars a seat')
    // saved: only the sources it cites
    expect(t.library.turns(id)[0]).toMatchObject({ answer: 'It is **twenty dollars** a seat [1].', sources: [{ n: 1, excerpt: expect.stringContaining('Twenty dollars a seat is our price.') }] })
    expect(t.library.turns(id)[0].sources[0].transcript).toEqual(v.turns[0].sources[0].transcript)
    expect(t.views.find(x => x.turns[0]?.status === 'answering' && x.turns[0].sources.length)?.turns[0].sources[0].transcript).toEqual(v.turns[0].sources[0].transcript)
  })

  it('numbers the sources meeting by meeting, and saves an answer citing one meeting several times with one citation', async () => {
    const t = await rig({ llm: { chat: async (prompt) => { t.prompts.push(prompt); return 'Twenty dollars a seat [1][2] [3].' } } })
    const other = t.store.createMeeting({ title: 'Seat count', startedAt: now - 3_600_000, endedAt: now, eventId: null, app: null, attendees: [], state: 'done' })
    // long enough lines that each is its own chunk
    const long = (s: string) => `${s} ${'and so on '.repeat(160)}`
    t.store.addSegments([
      { meetingId: other.id, track: 'them', startMs: 1000, endMs: 2000, text: long('Twenty dollars a seat for fifty seats.'), speaker: 'Ann Lee' },
      { meetingId: other.id, track: 'them', startMs: 9000, endMs: 10_000, text: long('Again twenty dollars a seat.'), speaker: 'Ann Lee' },
    ])
    const { id, done } = t.chats.ask(null, 'Who said twenty dollars a seat?')
    await done
    const turn = t.chats.view(id)!.turns[0]
    const order = turn.sources.map((s) => s.meetingId)
    // each meeting's parts sit together
    expect(order.filter((m, i) => i === 0 || m !== order[i - 1])).toHaveLength(new Set(order).size)
    expect(t.prompts[0].match(/^Meeting: /gm)).toHaveLength(2)
    expect(new Set(turn.sources.map((s) => s.meetingId)).size).toBe(2)
    expect(t.views.filter(v => v.id === id).map(v => v.turns[0]?.step)).toContainEqual({ kind: 'reading', meetings: 2, title: turn.sources[0].title })
    // [1][2] [3] cite at most two meetings: one citation each
    const cited = turn.answer.match(/\[([\d, ]+)\]/)![1].split(', ').map(Number)
    expect(new Set(cited.map((n) => turn.sources[n - 1].meetingId)).size).toBe(cited.length)
  })

  it('a follow-up in the same conversation sees the turns before it', async () => {
    const t = await rig()
    const first = t.chats.ask(null, 'What did Tarun say about the price?')
    await first.done
    await t.chats.ask(first.id, 'Is that per month?').done
    expect(t.prompts[1]).toContain('<asked>\nWhat did Tarun say about the price?\n</asked>')
    expect(t.chats.view(first.id)!.turns).toHaveLength(2)
    expect(t.chats.list()).toHaveLength(1)
  })

  it('a follow-up that names no meeting stays on the meetings the answer before used', async () => {
    const t = await rig()
    const wedding = t.store.createMeeting({ title: 'Wedding plans', startedAt: now - 3_600_000, endedAt: now, eventId: null, app: null, attendees: [{ name: 'Dee Ray', email: null }], state: 'done' })
    t.store.addSegments([{ meetingId: wedding.id, track: 'them', startMs: 1000, endMs: 2000, text: 'The tasting went really well.', speaker: 'Dee Ray' }])
    await t.deps.indexer.schedule()
    const first = t.chats.ask(null, 'What did Tarun say about the price?')
    await first.done
    await t.chats.ask(first.id, "that's the call! how did you think it went?").done
    expect(t.prompts[1]).toContain('Meeting: Pricing call')
    expect(t.prompts[1]).not.toContain('Wedding plans')
  })

  it('rename and delete; the list is newest first', async () => {
    const t = await rig()
    const a = t.chats.ask(null, 'First?'); await a.done
    const b = t.chats.ask(null, 'Second?'); await b.done
    expect(t.chats.list().map((c) => c.title)).toEqual(['Second?', 'First?'])
    t.chats.rename(a.id, '  Pricing  ')
    expect(t.chats.view(a.id)!.title).toBe('Pricing')
    t.chats.remove(b.id)
    expect(t.chats.list().map((c) => c.id)).toEqual([a.id])
    expect(t.chats.view(b.id)).toBeUndefined()
  })

  it('stop keeps what was written so far', async () => {
    let release = () => {}
    const t = await rig({ llm: { chat: async (_p, onToken) => { onToken('Half '); await new Promise<void>((r) => { release = r }); return 'Half and more' } } })
    const { id, done } = t.chats.ask(null, 'Q?')
    await new Promise((r) => setTimeout(r, 20))
    t.chats.stop(id)
    release()
    await done
    expect(t.chats.view(id)!.turns[0]).toMatchObject({ answer: 'Half', status: 'stopped' })
  })

  it('a long title is cut at a word', async () => {
    const t = await rig()
    const { id, done } = t.chats.ask(null, 'What did everyone say about the new pricing plan for teams and the yearly discount we talked about?')
    await done
    expect(t.chats.view(id)!.title).toBe('What did everyone say about the new pricing plan for…')
  })

  it('says when answers wait for the notes model (first run)', async () => {
    let have = false
    const t = await rig({ waitsForModel: () => !have })
    const { id, done } = t.chats.ask(null, 'Q?')
    expect(t.chats.view(id)!.waitsForModel).toBe(true)
    have = true
    expect(t.chats.view(id)!.waitsForModel).toBe(false)
    await done
  })

  it('an answer that fails says so, and asking again replaces it', async () => {
    let fail = true
    const t = await rig({ llm: { chat: async (_p, onToken) => { if (fail) throw new Error('boom'); onToken('Fine.'); return 'Fine.' } } })
    const a = t.chats.ask(null, 'Q?')
    await a.done
    expect(t.chats.view(a.id)!.turns.map((x) => x.status)).toEqual(['failed'])
    fail = false
    await t.chats.ask(a.id, 'Q?').done
    expect(t.chats.view(a.id)!.turns.map((x) => [x.status, x.answer])).toEqual([['done', 'Fine.']])
  })

  it('a recording that needs the room stops the answer midway: what was written goes, it waits, then answers in full', async () => {
    let recording = false
    const queue = createQueue({ recording: () => recording, smallMac: true })
    let calls = 0
    let release = () => {}
    const t = await rig({ queue, llm: { chat: async (_p, onToken, opts) => {
      calls++
      if (calls === 1) { onToken('Half '); await new Promise<void>((r) => { release = r }); return 'Half' }
      onToken('Whole answer [1].'); return 'Whole answer [1].'
    } } })
    const { id, done } = t.chats.ask(null, 'Q?')
    await new Promise((r) => setTimeout(r, 20))
    expect(t.chats.view(id)!.turns[0].answer).toBe('Half ')
    recording = true
    queue.recordingChanged()
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(t.chats.view(id)!.turns[0]).toMatchObject({ status: 'waiting', answer: '' })
    recording = false
    queue.recordingChanged()
    await done
    expect(t.chats.view(id)!.turns[0]).toMatchObject({ status: 'done', answer: 'Whole answer [1].' })
  })
})

it('the shared store uses the full live transcript for one meeting, then keeps the answer and initial chip', async () => {
  const t = await rig({ llm: { chat: async (prompt, onToken) => { t.prompts.push(prompt); onToken('Twenty dollars.'); return 'Twenty dollars.' } } })
  t.store.updateMeeting(t.meeting.id, { state: 'recording', endedAt: null })
  const chips = [{ kind: 'meeting' as const, id: t.meeting.id }]
  const id = t.library.current(chips)
  expect(t.chats.view(id)).toMatchObject({ chips, draftChips: chips, firstChips: null })
  t.library.setDraft(id, 'What is the price?')
  await t.chats.ask(id, 'What is the price?').done
  expect(t.prompts[0]).toContain('Tarun Shah: Twenty dollars a seat')
  expect(t.prompts[0].startsWith(libraryHead)).toBe(false)
  expect(t.chats.view(id)).toMatchObject({ draft: '', chips, firstChips: chips, turns: [{ answer: 'Twenty dollars.', status: 'done' }] })
  expect(t.store.chatTurns(t.meeting.id)).toEqual([])
  t.chats.context(id, [])
  expect(t.chats.view(id)).toMatchObject({ chips, firstChips: chips, draftChips: [] })
  t.chats.removeContext(id, chips[0])
  expect(t.chats.view(id)).toMatchObject({ chips: [], firstChips: chips, turns: [{ answer: 'Twenty dollars.' }] })
})

it('an empty chip scope never reads unrelated meetings, while folder and meeting chips are unioned', async () => {
  const t = await rig()
  const folder = t.store.createFolder('Project')
  const id = t.library.current([{ kind: 'folder', id: folder.id }])
  await t.chats.ask(id, 'What was decided?').done
  expect(t.prompts[0]).not.toContain('Twenty dollars a seat')
  t.store.addToFolder(folder.id, t.meeting.id)
  const prepared = t.store.createMeeting({ title: 'Prep', startedAt: now, endedAt: null, state: 'prepared', eventId: null, app: null, attendees: [] })
  t.store.setNotes(prepared.id, { mine: 'Ask about the October budget.' })
  t.chats.context(id, [{ kind: 'folder', id: folder.id }, { kind: 'meeting', id: prepared.id }])
  expect(t.chats.view(id)).toMatchObject({ chips: [{ kind: 'folder', id: folder.id }], draftChips: [{ kind: 'meeting', id: prepared.id }] })
  await t.chats.ask(id, 'What are my next steps?').done
  expect(t.chats.view(id)).toMatchObject({ chips: [{ kind: 'folder', id: folder.id }, { kind: 'meeting', id: prepared.id }], draftChips: [] })
  expect(t.prompts.at(-1)).toContain('Twenty dollars a seat')
  expect(t.prompts.at(-1)).toContain('October budget')
  const scopes = [[{ kind: 'folder', id: folder.id, title: 'Project' }], [{ kind: 'folder', id: folder.id, title: 'Project' }, { kind: 'meeting', id: prepared.id, title: 'Prep' }]]
  expect(t.chats.view(id)!.turns.map(turn => turn.scope)).toEqual(scopes)
  expect(hookConversations(t.deps).view(id)!.turns.map(turn => turn.scope)).toEqual(scopes)
})

it('does not acknowledge and discard a draft when its conversation is deleted or already answering', async () => {
  let recording = false
  const queue = createQueue({ recording: () => recording, smallMac: true })
  const t = await rig({ queue })
  recording = true
  const id = t.library.current([])
  const first = t.chats.ask(id, 'First question')
  t.library.setDraft(id, 'Keep my second question')
  expect(() => t.chats.ask(id, 'Keep my second question')).toThrow('already running')
  expect(() => t.chats.removeContext(id, { kind: 'meeting', id: t.meeting.id })).toThrow('current answer')
  expect(t.library.conversation(id)?.draft).toBe('Keep my second question')
  t.chats.stop(id); await first.done
  t.chats.removeContext(id, { kind: 'meeting', id: t.meeting.id })
  expect(t.chats.view(id)?.chips).toEqual([])
  t.chats.remove(id)
  expect(() => t.chats.ask(id, 'Keep this too')).toThrow('not found')
})

describe('the step an answer is on, shown until its first words', () => {
  it('across meetings: searching, then reading the meetings found (one by its title)', async () => {
    const t = await rig()
    const { id, done } = t.chats.ask(null, 'What did Tarun say about the price?')
    await done
    const steps = t.views.filter((v) => v.id === id).map((v) => v.turns[0]?.step).filter(Boolean)
    expect(steps[0]).toEqual({ kind: 'searching' })
    expect(steps).toContainEqual({ kind: 'reading', meetings: 1, title: 'Pricing call' })
  })
  it('one meeting: reading it by its title', async () => {
    // reading takes a moment, so the step reaches the window before the first words
    const t = await rig({ llm: { chat: async (prompt, onToken) => { t.prompts.push(prompt); await new Promise((r) => setTimeout(r, 80)); onToken('Twenty.'); return 'Twenty.' } } })
    const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
    await t.chats.ask(id, 'What is the price?').done
    expect(t.views.map((v) => v.turns[0]?.step)).toContainEqual({ kind: 'reading', title: 'Pricing call' })
  })
})

describe('warm: one meeting read in when its conversation opens', () => {
  const settle = () => new Promise((r) => setTimeout(r, 20))
  it('reads the meeting in for a conversation about exactly one meeting, once for repeated opens', async () => {
    const t = await rig()
    const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
    t.chats.warm(id); t.chats.warm(id)
    await settle()
    t.chats.warm(id)
    await settle()
    expect(t.read).toHaveLength(1)
    expect(t.read[0]).toContain('Twenty dollars a seat is our price.')
    await t.chats.ask(id, 'What is the price?').done
    expect(t.prompts[0].startsWith(t.read[0])).toBe(true)
  })
  it('nothing for a global conversation, a folder, or when it is not allowed (the model is missing, a small Mac records)', async () => {
    const t = await rig()
    t.chats.warm(t.library.current([]))
    t.chats.warm(t.library.current([{ kind: 'folder', id: t.store.createFolder('Project').id }]))
    await settle()
    expect(t.read).toEqual([])
    const off = await rig({ warmAllowed: () => false })
    off.chats.warm(off.library.current([{ kind: 'meeting', id: off.meeting.id }]))
    const waiting = await rig({ waitsForModel: () => true })
    waiting.chats.warm(waiting.library.current([{ kind: 'meeting', id: waiting.meeting.id }]))
    await settle()
    expect([...off.read, ...waiting.read]).toEqual([])
  })
})


describe('questions waiting for the first notes download', () => {
  it.each(['meeting', 'library'])('answers a waiting %s question when the model arrives', async scope => {
    let ready = true
    const queue = createQueue({ smallMac: false, recording: () => false, modelReady: () => ready })
    const t = await rig({ queue, waitsForModel: () => !ready })
    ready = false
    const cid = scope === 'meeting' ? t.library.current([{ kind: 'meeting', id: t.meeting.id }]) : null
    const { id, done } = t.chats.ask(cid, 'What is the price?')
    expect(t.chats.view(id)?.turns[0].status).toBe('waiting')
    expect(t.library.turns(id)[0].waitingModel).toBe(true)
    expect(t.prompts).toEqual([])
    ready = true; queue.modelArrived()
    await done
    expect(t.chats.view(id)?.turns[0].status).toBe('done')
    expect(t.library.waitingTurns()).toEqual([])
    expect(t.prompts).toHaveLength(1)
  })

  it.each([
    ['meeting', false], ['library', false], ['meeting', true], ['library', true],
  ] as const)('resumes the same saved %s question after reopening the database (model already ready: %s)', async (scope, readyOnRestart) => {
    let ready = true
    const queue = createQueue({ smallMac: false, recording: () => false, modelReady: () => ready })
    const t = await rig({ queue, waitsForModel: () => !ready })
    ready = false
    const cid = scope === 'meeting' ? t.library.current([{ kind: 'meeting', id: t.meeting.id }]) : null
    const { id } = t.chats.ask(cid, 'What is the price?')
    const saved = t.library.turns(id)[0]
    t.store.close(); stores.splice(stores.indexOf(t.store), 1)
    const store = openStore(t.file); stores.push(store)
    const library = new Library(store.db)
    ready = readyOnRestart
    const resumedQueue = createQueue({ smallMac: false, recording: () => false, modelReady: () => ready })
    const engine = new FakeEngine()
    const embedder = createEmbedder({ engine, modelPath: () => '/m/e.gguf', id: 'fake', dims: 768 })
    const indexer = createIndexer({ store, library, embedder, queue: resumedQueue })
    const resumed = hookConversations({ ...t.deps, store, library, embedder, indexer, queue: resumedQueue })
    if (!ready) expect(resumed.view(id)?.turns[0].status).toBe('waiting')
    ready = true; resumedQueue.modelArrived()
    await expect.poll(() => resumed.view(id)?.turns[0].status).toBe('done')
    expect(library.turns(id)).toHaveLength(1)
    expect(library.turns(id)[0]).toMatchObject({ id: saved.id, question: saved.question, waitingModel: false })
    expect(t.prompts).toHaveLength(1)
    if (scope === 'meeting') expect(resumed.view(id)?.chips).toMatchObject([{ kind: 'meeting', id: t.meeting.id }])
  })

  it('queues imported waiting questions on refresh, without duplicating running work', async () => {
    let ready = true
    const queue = createQueue({ smallMac: false, recording: () => false, modelReady: () => ready })
    const t = await rig({ queue, waitsForModel: () => !ready })
    ready = false
    const id = t.library.current([], true)
    const turn = t.library.addTurn(id, 'Imported waiting question', now, true)
    t.chats.refresh(); t.chats.refresh()
    expect(t.chats.view(id)?.turns).toMatchObject([{ id: turn, status: 'waiting' }])
    ready = true; queue.modelArrived()
    await expect.poll(() => t.chats.view(id)?.turns[0].status).toBe('done')
    expect(t.library.turns(id)).toHaveLength(1)
    expect(t.prompts).toHaveLength(1)
  })

  it('keeps cancelled questions stopped and never resumes an interrupted answer', async () => {
    let ready = true
    const queue = createQueue({ smallMac: false, recording: () => false, modelReady: () => ready })
    const t = await rig({ queue, waitsForModel: () => !ready })
    ready = false
    const { id, done } = t.chats.ask(null, 'Cancel this question')
    t.chats.stop(id); await done
    expect(t.library.waitingTurns()).toEqual([])
    const other = t.library.current([], true)
    t.library.addTurn(other, 'Interrupted during inference')
    const resumed = hookConversations(t.deps)
    expect(resumed.view(id)?.turns[0].status).toBe('stopped')
    expect(resumed.view(other)?.turns[0].status).toBe('stopped')
    ready = true; queue.modelArrived()
    expect(t.prompts).toEqual([])
  })
})

describe('one question from another app (askOnce)', () => {
  it('answers across meetings with the sources it cites, and keeps no conversation in Ask', async () => {
    const t = await rig()
    const got = await t.chats.askOnce('What did Tarun say about the price?', [])
    expect(got).toEqual({ answer: 'It is **twenty dollars** a seat [1].', sources: [expect.objectContaining({ n: 1, meetingId: t.meeting.id, title: 'Pricing call', atMs: 724_000 })] })
    expect(t.chats.list()).toEqual([])
    expect(t.library.conversations()).toEqual([])
  })
  it('reads only the meetings it is given', async () => {
    const t = await rig()
    const folder = t.store.createFolder('Project')
    await t.chats.askOnce('What was decided?', [{ kind: 'folder', id: folder.id }])
    expect(t.prompts[0]).not.toContain('Twenty dollars a seat')
  })
  it('says the notes model is not ready instead of waiting for it', async () => {
    const t = await rig({ waitsForModel: () => true })
    expect(await t.chats.askOnce('What did Tarun say?', [])).toEqual({ unavailable: 'model' })
    expect(t.prompts).toEqual([])
    expect(t.library.conversations()).toEqual([])
  })
  it('stops an answer that takes too long and gives what was written', async () => {
    const t = await rig({ llm: { chat: (_p, onToken) => new Promise(() => { onToken('Twenty ') }) } })
    const got = await t.chats.askOnce('What did Tarun say?', [], { timeoutMs: 50 })
    expect(got).toMatchObject({ answer: 'Twenty', stopped: true })
  })
})

describe('regenerating an answer', () => {
  it('replaces an earlier answer in place, keeping its scope, later turns and the draft', async () => {
    let answer = 'Original answer.'
    const t = await rig({ llm: { chat: async (prompt, token) => { t.prompts.push(prompt); token(answer); return answer } } })
    const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
    await t.chats.ask(id, 'Original question?').done
    t.chats.removeContext(id, { kind: 'meeting', id: t.meeting.id })
    await t.chats.ask(id, 'Later question?').done
    const before = t.chats.view(id)!
    t.chats.context(id, [{ kind: 'meeting', id: t.meeting.id }])
    t.chats.draft(id, 'Keep my draft')
    const draftChips = t.chats.view(id)!.draftChips
    answer = 'Replacement answer.'
    await t.chats.regenerate(id, before.turns[0].id).done
    const after = t.chats.view(id)!
    expect(after.turns).toHaveLength(2)
    expect(after.turns[0]).toMatchObject({ ...before.turns[0], answer, status: 'done' })
    expect(after.turns[1]).toEqual(before.turns[1])
    expect(after).toMatchObject({ draft: 'Keep my draft', chips: before.chips, draftChips })
    expect(t.prompts.at(-1)).toContain('Twenty dollars a seat')
    expect(t.prompts.at(-1)).not.toContain('Later question?')
    expect(t.prompts.at(-1)).not.toContain('Original answer.')
    expect(hookConversations(t.deps).view(id)!.turns.map(({ id, question, answer, scope }) => ({ id, question, answer, scope }))).toEqual(after.turns.map(({ id, question, answer, scope }) => ({ id, question, answer, scope })))
  })

  it('rejects regeneration during a queued or streaming answer, including on another turn', async () => {
    let release!: () => void
    const t = await rig()
    const first = t.chats.ask(null, 'First?'); await first.done
    const turn = t.chats.view(first.id)!.turns[0]
    const original = await t.deps.model.llm()
    original.chat = async (_prompt, token) => { token('Working'); await new Promise<void>(r => { release = r }); return 'Done' }
    const next = t.chats.ask(first.id, 'Second?')
    expect(() => t.chats.regenerate(first.id, turn.id)).toThrow('already running')
    await expect.poll(() => !!release).toBe(true)
    expect(() => t.chats.regenerate(first.id, turn.id)).toThrow('already running')
    release(); await next.done
    expect(t.chats.view(first.id)!.turns[0]).toEqual(turn)
    expect(() => t.chats.regenerate(first.id, -1)).toThrow('Turn not found')
    const other = t.library.current([], true)
    expect(() => t.chats.regenerate(other, turn.id)).toThrow('Turn not found')
  })

  it('keeps the original answer on failure and retries a failed answer at the same ID', async () => {
    let fail = false
    const t = await rig({ llm: { chat: async () => { if (fail) throw new Error('regeneration failed'); return 'Saved answer [1].' } } })
    const first = t.chats.ask(null, 'Question?'); await first.done
    const before = t.chats.view(first.id)!.turns[0]
    fail = true
    await t.chats.regenerate(first.id, before.id).done
    expect(t.chats.view(first.id)!.turns[0]).toMatchObject({ ...before, status: 'failed' })
    expect(hookConversations(t.deps).view(first.id)!.turns[0]).toEqual(before)
    fail = false
    await t.chats.regenerate(first.id, before.id).done
    expect(t.chats.view(first.id)!.turns).toEqual([before])
    fail = true
    const failed = t.chats.ask(null, 'Initially fails?'); await failed.done
    const failedId = t.chats.view(failed.id)!.turns[0].id
    fail = false
    await t.chats.regenerate(failed.id, failedId).done
    expect(t.library.turns(failed.id)).toMatchObject([{ id: failedId, question: 'Initially fails?', answer: 'Saved answer [1].' }])
  })
})

it('cancelling regeneration retains the previous answer in memory and on disk', async () => {
  const t = await rig()
  const first = t.chats.ask(null, 'Question?'); await first.done
  const before = t.chats.view(first.id)!.turns[0]
  let release!: () => void
  const llm = await t.deps.model.llm()
  llm.chat = async (_prompt, token) => { token('Partial replacement'); await new Promise<void>(r => { release = r }); return 'New' }
  const redo = t.chats.regenerate(first.id, before.id)
  await expect.poll(() => !!release).toBe(true)
  t.chats.stop(first.id); release(); await redo.done
  expect(t.chats.view(first.id)!.turns[0]).toMatchObject({ ...before, status: 'stopped' })
  expect(t.library.turns(first.id)[0]).toMatchObject({ id: before.id, answer: before.answer, stopped: true })
})

// The same patch runs before and after Y466 adds the agent implementation.
it.skipIf(!existsSync(new URL('../src/main/library/agent.ts', import.meta.url)))('regenerates through the agent with the saved scope and retains its previous steps on failure', async () => {
  const t = await rig()
  t.store.setNotes(t.meeting.id, { enhanced: 'Twenty dollars a seat is our price.' })
  let answer = 'Original price is twenty dollars [1].', fail = false, calls = 0
  const histories: string[] = []
  const deps = { ...t.deps, agentEnabled: () => true, model: { llm: async () => ({
    ...await t.deps.model.llm(), chat: async () => { throw new Error('Must use the agent') },
    agent: async (req: { history: any[] }, token: (text: string) => void) => {
      calls++; histories.push(JSON.stringify(req.history))
      if (fail) throw new Error('Agent failed')
      token(answer)
      return { text: answer, history: req.history, calls: [], read: 1, written: 1 }
    },
  }) } }
  const chats = hookConversations(deps)
  const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
  await chats.ask(id, 'What was decided?').done
  expect(calls).toBeGreaterThan(0)
  const before = chats.view(id)!.turns[0]
  expect(before.status).toBe('done')
  chats.removeContext(id, { kind: 'meeting', id: t.meeting.id })
  chats.draft(id, 'Keep my draft')
  answer = 'Replacement price is twenty dollars [1].'
  await chats.regenerate(id, before.id).done
  const replaced = chats.view(id)!.turns[0]
  expect(replaced).toMatchObject({ id: before.id, question: before.question, scope: before.scope, answer, status: 'done' })
  expect(replaced.sources.map(source => source.meetingId)).toEqual([t.meeting.id])
  expect(histories.at(-1)).not.toContain('Original price')
  expect(chats.view(id)).toMatchObject({ chips: [], draft: 'Keep my draft' })
  const saved = t.library.turns(id)[0]
  fail = true
  await chats.regenerate(id, before.id).done
  expect(chats.view(id)!.turns).toEqual([{ ...replaced, status: 'failed' }])
  expect(t.library.turns(id)).toEqual([saved])
})

it('streams one stable activity row per call and reloads its recorded duration and meeting target', async () => {
  let turns = 0, stamp = now
  const t = await rig({ llm: { agent: async request => {
    if (++turns === 1) return { history: request.history, text: '', calls: [{ name: 'search_words', args: { words: 'price' } }], read: 1, written: 1 }
    stamp += 4200
    return { history: request.history, text: 'It is twenty dollars a seat. [1]', calls: [], read: 1, written: 1 }
  } } })
  const deps = { ...t.deps, agentEnabled: () => true, now: () => stamp }
  const chats = hookConversations(deps)
  const { id, done } = chats.ask(null, 'What was the price?')
  await done
  const turn = chats.view(id)!.turns[0]
  expect(turn.status).toBe('done')
  const calls = turn.steps!.filter(step => step.call)
  expect(calls).toHaveLength(1)
  expect(calls[0]).toMatchObject({ call: { id: '1', name: 'search_words', status: 'done', query: 'price', needsApproval: false }, meetings: [{ meetingId: t.meeting.id, title: t.meeting.title }] })
  expect(calls[0].call!.durationMs).toBeGreaterThanOrEqual(0)
  expect(t.views.some(view => view.turns[0]?.steps?.some(step => step.call?.id === '1' && step.call.status === 'running'))).toBe(true)
  expect(turn.steps![0].runDurationMs).toBe(4200)
  const reloaded = hookConversations(deps).view(id)!.turns[0]
  expect(reloaded.steps).toEqual(turn.steps)
  expect(reloaded.status).toBe('done')
})

it('settles and saves a stopped activity immediately without letting late tool events change it', async () => {
  const t = await rig({ llm: { agent: async request => ({ history: request.history, text: '', calls: [{ name: 'search_words', args: { words: 'price' } }], read: 1, written: 1 }) } })
  const chats = hookConversations({ ...t.deps, agentEnabled: () => true, send(view) {
    t.views.push(view)
    if (view.turns[0]?.steps?.some(step => step.call?.status === 'running')) chats.stop(view.id)
  } })
  const { id, done } = chats.ask(null, 'What was the price?')
  await done
  const turn = chats.view(id)!.turns[0]
  expect(turn.status).toBe('stopped')
  expect(turn.steps!.filter(step => step.call)).toMatchObject([{ call: { id: '1', status: 'cancelled' } }])
  expect(turn.steps![0].runDurationMs).toBeGreaterThanOrEqual(0)
  const settled = JSON.stringify(turn.steps)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(JSON.stringify(chats.view(id)!.turns[0].steps)).toBe(settled)
  expect(t.library.turns(id)[0].steps).toEqual(turn.steps)
})

it('retains the previous agent answer and its recorded activity when regeneration is cancelled', async () => {
  const t = await rig()
  t.store.setNotes(t.meeting.id, { enhanced: 'Twenty dollars a seat is our price.' })
  let stamp = now, hold = false, release: (() => void) | undefined
  const deps = { ...t.deps, now: () => stamp, agentEnabled: () => true, model: { llm: async () => ({
    ...await t.deps.model.llm(),
    agent: async (request: { history: any[] }) => {
      if (hold) await new Promise<void>(resolve => { release = resolve })
      stamp += 100
      return { text: 'The price is twenty dollars. [1]', history: request.history, calls: [], read: 1, written: 1 }
    },
  }) } }
  const chats = hookConversations(deps)
  const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
  await chats.ask(id, 'What was decided?').done
  const before = chats.view(id)!.turns[0]
  expect(before.steps![0].runDurationMs).toBe(100)
  hold = true
  const redo = chats.regenerate(id, before.id)
  await expect.poll(() => !!release).toBe(true)
  stamp += 1000
  chats.stop(id)
  await redo.done
  expect(chats.view(id)!.turns[0]).toEqual({ ...before, status: 'stopped' })
  expect(t.library.turns(id)[0]).toMatchObject({ answer: before.answer, steps: before.steps, stopped: true })
  release!()
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(chats.view(id)!.turns[0]).toEqual({ ...before, status: 'stopped' })
})


it('keeps the elapsed origin across model loading, completed reads and generation', async () => {
  let stamp = now, release!: () => void
  const t = await rig()
  t.store.setNotes(t.meeting.id, { enhanced: 'The price is twenty dollars.' })
  const deps = { ...t.deps, now: () => stamp, agentEnabled: () => true, model: { needsLoad: () => true, llm: async () => {
    stamp += 2000
    return { ...await t.deps.model.llm(), agent: async (request: { history: any[] }) => {
      await new Promise<void>(resolve => { release = resolve })
      return { text: 'The price is twenty dollars. [1]', history: request.history, calls: [], read: 1, written: 1 }
    } }
  } } }
  const chats = hookConversations(deps)
  const id = t.library.current([{ kind: 'meeting', id: t.meeting.id }])
  const job = chats.ask(id, 'What was decided?')
  await expect.poll(() => !!release).toBe(true)
  const live = chats.view(id)!.turns[0]
  expect(live).toMatchObject({ status: 'answering', answer: '', startedAt: now, step: { kind: 'thinking' } })
  expect(live.steps!.some(step => step.kind === 'summary')).toBe(true)
  stamp += 5000; release(); await job.done
  const done = chats.view(id)!.turns[0]
  expect(done.startedAt).toBeUndefined()
  expect(done.steps![0].runDurationMs).toBe(7000)
})
