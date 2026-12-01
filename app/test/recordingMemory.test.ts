import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hookTranscription, settleTranscription, stopTranscriptionServer } from '../src/main/asr'
import type { WhisperServer } from '../src/main/asr/server'
import { Capture, encodeFrame, hookCapture, recordingFinished, type CaptureOpts, type CaptureProc } from '../src/main/capture'
import type { Engine } from '../src/main/engine'
import { createEmbedder } from '../src/main/library/embedder'
import { activeMeeting, initMeetings, onMeetingStart, onMeetingStop, startMeeting, stopMeeting } from '../src/main/meeting'
import { createNotesModel } from '../src/main/notes/model'
import { createQueue, SPEECH_RELEASE_WAIT_MS } from '../src/main/notes/queue'
import { openStore } from '../src/main/store'

vi.mock('../src/main/asr/aec3', () => ({ loadAec3: async () => {}, aec3: () => null }))
const deferred = () => {
  let resolve!: () => void, reject!: (e: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.useRealTimers(); vi.restoreAllMocks()
})

async function rig(smallMac: boolean, parakeet = false) {
  const store = openStore(':memory:')
  initMeetings(store)
  const notes = deferred(), embed = deferred()
  const engine: Engine = {
    load: async (_path, contextSize) => ({ contextSize }), onExit: () => {}, dispose: () => {},
    count: async texts => texts.map(() => 1), preload: async () => 0,
    chat: async () => '', embed: async () => [[1]],
    unload: vi.fn(() => notes.promise), unloadEmbed: vi.fn(() => embed.promise),
  }
  const model = createNotesModel({ engine, modelPath: () => '/notes.gguf' })
  const embedder = createEmbedder({ engine, modelPath: () => '/embed.gguf', id: 'test', dims: 1 })
  await model.llm(); await embedder.query('test')
  const queue = createQueue({ recording: () => !!activeMeeting(), smallMac,
    onIdle: async () => { await Promise.all([model.unload().catch(e => console.error('notes unload failed', e)), embedder.unload()]) },
  })
  let runs = 0
  const summary = queue.enqueue(async signal => {
    if (++runs === 1) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
  }, 'enhance', 'summary')
  const off: Array<() => void> = []
  const onStart: typeof onMeetingStart = fn => { const dispose = onMeetingStart(fn); off.push(dispose); return dispose }
  const onStop: typeof onMeetingStop = fn => { const dispose = onMeetingStop(fn); off.push(dispose); return dispose }
  onStart(() => queue.recordingChanged()); onStop(() => queue.recordingChanged())
  const urls = vi.fn(async (_model: string) => 'http://speech.test')
  const server = (path: string) => ({ url: () => urls(path), resetBudget() {}, gpuAgain: () => false,
    timeoutMs: () => 30_000, timed() {}, stop: async () => {}, kill() {},
  }) as unknown as WhisperServer
  off.push(hookTranscription({ store, modelPath: () => '/whisper', beforeLoad: () => queue.beforeSpeech(),
    parakeet: () => parakeet ? { model: '/parakeet', lid: '/lid' } : undefined, spoken: () => parakeet ? 'multi' : 'en',
    send: () => {}, warn: () => {}, holdMs: 0, onStart, onStop, server,
  }))
  const events = new EventEmitter(), stdout = new PassThrough(), stdin = new PassThrough()
  const commands: string[] = []
  stdin.on('data', data => { commands.push(String(data).trim()); if (String(data).includes('stop')) setImmediate(() => events.emit('exit', 0, null)) })
  const proc: CaptureProc = { stdout, stdin, on(event, fn) { events.on(event, fn); return proc }, kill: () => { events.emit('exit', 0, null); return true } }
  const capture = vi.fn((_dir: string, _options?: CaptureOpts) => new Capture(proc))
  hookCapture({ dirOf: () => '/synthetic', onStart, onStop, stopMeeting: id => { stopMeeting(id) },
    speech: () => 'en-US', beforeSpeech: () => queue.beforeSpeech(), start: capture, join: async () => {},
  })
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
    detected_language: 'english', segments: [{ start: 0, end: 1, text: ' Words from the first second.' }],
  })))
  const begin = () => startMeeting({ title: 'test', event: null, app: null })
  const stop = async () => { const m = activeMeeting(); if (m) { stopMeeting(m.id); await recordingFinished(m.id) }; await settleTranscription(1000) }
  cleanups.push(async () => {
    notes.resolve(); embed.resolve(); await tick(); await stop()
    // Cancel the synthetic summary on big Macs, where recording correctly leaves it running.
    await queue.cancelAnalysis('summary')
    off.forEach(dispose => dispose()); stopTranscriptionServer(); store.close()
  })
  return { notes, embed, engine, queue, summary, runs: () => runs, urls, capture, commands, fetch, store, begin, stop,
    say: () => {
      const samples = Float32Array.from({ length: 32_000 }, (_, i) => i < 16_000 ? 0.3 * Math.sin(i / 10) : 0)
      for (let i = 0; i < samples.length; i += 1600) stdout.write(encodeFrame({ t: 'pcm', track: 'them', ms: i / 16, samples: samples.subarray(i, i + 1600) }))
    },
  }
}

describe('recording while notes release memory', () => {
  it.each([false, true])('waits for both models before warming speech (Parakeet: %s), without delaying capture', async parakeet => {
    const r = await rig(true, parakeet)
    r.begin()
    expect(r.capture).toHaveBeenCalledOnce()
    expect(r.capture.mock.calls[0][1]?.speech).toBeUndefined()
    await tick()
    expect(r.engine.unload).toHaveBeenCalledOnce(); expect(r.engine.unloadEmbed).toHaveBeenCalledOnce()
    expect(r.urls).not.toHaveBeenCalled(); expect(r.commands).not.toContain('speech en-US')
    r.notes.resolve(); await tick()
    expect(r.urls).not.toHaveBeenCalled()
    r.embed.resolve(); await tick()
    expect(r.urls.mock.calls.map(([path]) => path)).toEqual(parakeet ? ['/parakeet', '/lid'] : ['/whisper'])
    expect(r.commands).toContain('speech en-US')
    await r.stop(); await r.summary
    expect(r.runs()).toBe(2)
  })

  it('transcribes audio captured from the first second while unload is pending, even if Stop comes first', async () => {
    const r = await rig(true)
    const meeting = r.begin()
    r.say(); await tick()
    expect(r.fetch).not.toHaveBeenCalled(); expect(r.urls).not.toHaveBeenCalled()
    const stopped = r.stop()
    r.embed.resolve(); await tick()
    expect(r.urls).not.toHaveBeenCalled()
    expect(r.runs()).toBe(1)
    r.notes.resolve(); await stopped
    await r.summary; expect(r.runs()).toBe(2)
    expect(r.store.segments(meeting.id)).toMatchObject([{ startMs: 0, text: 'Words from the first second.' }])
    expect(r.commands).not.toContain('speech en-US')
  })

  it('keeps big Macs synchronous and leaves their summary running', async () => {
    const r = await rig(false, true)
    r.begin()
    expect(r.urls.mock.calls.map(([path]) => path)).toEqual(['/parakeet', '/lid'])
    expect(r.capture.mock.calls[0][1]?.speech).toBe('en-US')
    expect(r.engine.unload).not.toHaveBeenCalled(); expect(r.engine.unloadEmbed).not.toHaveBeenCalled()
    expect(r.runs()).toBe(1)
  })

  it('shares an unload already in flight instead of skipping the embedder after its used flag clears', async () => {
    const r = await rig(true)
    const waiting = r.queue.beforeSpeech()
    await tick()
    r.begin(); r.notes.resolve(); await tick()
    expect(r.engine.unloadEmbed).toHaveBeenCalledOnce(); expect(r.urls).not.toHaveBeenCalled()
    r.embed.resolve(); await waiting; await tick()
    expect(r.urls).toHaveBeenCalledOnce()
  })

  it('logs a failed unload but still waits for the other model', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await rig(true)
    r.begin(); r.notes.reject(new Error('synthetic unload failure')); await tick()
    expect(error).toHaveBeenCalled(); expect(r.urls).not.toHaveBeenCalled()
    r.embed.resolve(); await tick()
    expect(r.urls).toHaveBeenCalledOnce()
  })

  it('caps a hung unload at five seconds, logs once, and keeps capturing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const r = await rig(true)
    r.begin()
    expect(r.capture).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(SPEECH_RELEASE_WAIT_MS - 1)
    expect(r.urls).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(r.urls).toHaveBeenCalledOnce(); expect(r.commands).toContain('speech en-US')
    expect(warn).toHaveBeenCalledExactlyOnceWith('ASR', expect.stringContaining('5000 ms'))
  })
})
