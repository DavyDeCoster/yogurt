import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { openStore } from '../src/main/store'
import { hookNotes } from '../src/main/notes'
import { createNotesModel } from '../src/main/notes/model'
import { CANCEL_MODEL } from '../src/shared/engine-protocol'
import { createQueue } from '../src/main/notes/queue'
import { initMeetings, onMeetingStart, resumeMeeting, stopMeeting } from '../src/main/meeting'

const nativeDelay = 300
let held = 'chat'
const processes: Proc[] = []
// Native work can finish its current batch after acknowledging a cooperative abort.
class Proc extends EventEmitter {
  killed = false
  sent: any[] = []
  timers: ReturnType<typeof setTimeout>[] = []
  postMessage(request: any) {
    this.sent.push(request)
    if (request.type === 'chat') this.emit('message', { id: request.id, type: 'token', text: 'Partial summary' })
    const data = request.type === 'load' ? { contextSize: 32_768 } : request.type === 'count' ? request.texts.map(() => 1) : request.type === 'chat' ? 'Abandoned summary' : null
    this.timers.push(setTimeout(() => this.emit('message', { id: request.id, type: 'result', data }), request.type === held ? nativeDelay : 0))
  }
  kill() { this.killed = true; this.timers.forEach(clearTimeout); queueMicrotask(() => this.emit('exit', 0)); return true }
}
vi.mock('electron', () => ({ utilityProcess: { fork: () => { const proc = new Proc(); processes.push(proc); return proc } } }))
const { UtilityEngine } = await import('../src/main/engine')
afterEach(() => { processes.splice(0).forEach(proc => proc.kill()); vi.restoreAllMocks() })

it.each(['load', 'count', 'chat'])('stopping during %s releases generation before Resume, without waiting for native work', async stage => {
  held = stage
  const store = openStore(':memory:')
  const engine = new UtilityEngine('fixture-worker')
  const model = createNotesModel({ engine, modelPath: () => 'fixture.gguf' })
  const queue = createQueue({ recording: () => false, smallMac: false })
  const notes = hookNotes({ store, queue, model, transcribed: async () => {}, language: () => 'en', onStop: () => {}, send: () => {}, changed: () => {} })
  const meeting = store.createMeeting({ title: 'Synthetic planning', startedAt: 1, endedAt: 2, eventId: null, app: null, attendees: [], state: 'done' })
  store.setNotes(meeting.id, { mine: 'Keep this decision.', enhanced: 'Keep the saved summary.', edited: true })
  const before = store.notes(meeting.id)
  initMeetings(store)
  let recordingStarted = false
  const off = onMeetingStart(() => { recordingStarted = true })
  try {
    const baselineStart = performance.now()
    const baseline = notes.suspendForResume(meeting.id)
    await baseline.settled
    expect(resumeMeeting(meeting.id, { part: 1, startMs: 1000 })).toBeDefined()
    baseline.release(false)
    const baselineMs = performance.now() - baselineStart
    stopMeeting(meeting.id); recordingStarted = false
    const writing = notes.writeAgain(meeting.id)
    await vi.waitFor(() => expect(processes[0]?.sent.some(request => request.type === stage)).toBe(true), { interval: 1 })
    const started = performance.now()
    const stopped = notes.stop(meeting.id)
    const resume = notes.suspendForResume(meeting.id)
    await Promise.all([stopped, resume.settled, writing])
    expect(resumeMeeting(meeting.id, { part: 1, startMs: 1000 })).toBeDefined()
    const resumeMs = performance.now() - started
    expect(recordingStarted).toBe(true)
    expect(store.meeting(meeting.id)?.state).toBe('recording')
    resume.release(false)
    console.info('RESUME TIMING', JSON.stringify({ stage, nativeDelayMs: nativeDelay, baselineMs, stopThenResumeMs: resumeMs }))
    expect(store.notes(meeting.id)).toEqual(before)
    expect(processes[0].killed).toBe(true)
    expect(model.loaded()).toBeUndefined()
    expect(resumeMs - baselineMs).toBeLessThan(100)
    expect(queue.busy()).toBe(false)
    stopMeeting(meeting.id)
    held = 'none'
    await notes.writeAgain(meeting.id)
    expect(processes).toHaveLength(2)
    expect(processes[1].sent[0].type).toBe('load')
    expect(notes.view(meeting.id).status).toBe('done')
  } finally { off(); stopMeeting(meeting.id); engine.dispose(); store.close() }
})

it.each(['chat', 'preload'])('aborting %s kills the busy worker and ignores its late tokens', async stage => {
  held = stage
  const engine = new UtilityEngine('fixture-worker'), abort = new AbortController()
  const words: string[] = []
  const messages = [{ role: 'user' as const, content: 'Synthetic notes' }]
  const pending = (stage === 'chat' ? engine.chat({ messages }, text => words.push(text), abort.signal) : engine.preload(messages, abort.signal)).catch(error => error)
  const proc = processes[0]
  const before = [...words]
  abort.abort(CANCEL_MODEL)
  proc.emit('message', { id: proc.sent[0].id, type: 'token', text: 'Late token' })
  try {
    expect(proc.killed).toBe(true)
    expect(await pending).toBeInstanceOf(Error)
    expect(words).toEqual(before)
  } finally { engine.dispose() }
})

it('aborting a finished job cannot kill a later job on the same worker', async () => {
  held = 'none'
  const engine = new UtilityEngine('fixture-worker'), abort = new AbortController()
  const messages = [{ role: 'user' as const, content: 'Synthetic notes' }]
  await engine.chat({ messages }, () => {}, abort.signal)
  held = 'chat'
  const next = engine.chat({ messages }, () => {}).catch(error => error)
  abort.abort()
  expect(processes[0].killed).toBe(false)
  expect(processes[0].sent.some(request => request.type === 'abort')).toBe(false)
  await next
  engine.dispose()
})

it('a scheduling pause still aborts cooperatively and keeps the loaded worker', async () => {
  held = 'chat'
  const engine = new UtilityEngine('fixture-worker'), abort = new AbortController()
  const pending = engine.chat({ messages: [{ role: 'user', content: 'Synthetic notes' }] }, () => {}, abort.signal)
  abort.abort()
  const proc = processes[0]
  expect(proc.sent[1]).toMatchObject({ type: 'abort', targetId: proc.sent[0].id })
  expect(proc.killed).toBe(false)
  await pending
  engine.dispose()
})
