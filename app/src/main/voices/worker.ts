import { createReadStream } from 'node:fs'
import { cpus } from 'node:os'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { spectral, type Level } from './cluster'
import { helperDecode } from '../asr/backfill'
import { voiceTurns, type Span } from './run'
import { sherpaEngine } from './sherpa'

/**
 * The voices of one recording, told apart in a utility process of its own: the models take a few minutes of CPU on a
 * long meeting, and the app stays responsive meanwhile. Asked once per recording, after it is finished (index.ts).
 */
/**
 * spans: the transcript's lines of one side, on meeting time. known: windows embedded while the meeting was recorded,
 * [key, embedding]; clips: the audio of windows not embedded yet that is still in memory, [key, samples]. With both
 * covering everything the recording is never opened.
 */
export type VoicesRequest = { file: string; helper: string; embedding: string; spans: Span[]; known?: Array<[string, Float32Array]>; clips?: Array<[string, Float32Array]> }
/** a round while the meeting is recorded: these windows embedded and nothing else (precompute.ts) */
export type EmbedRequest = { embed: true; embedding: string; clips: Array<[string, Float32Array]> }
export type VoicesEvent =
  | { type: 'progress'; seconds: number }
  | { type: 'result'; turns: Array<{ startMs: number; endMs: number; voice: number }>; voices: number; short?: { byVoice: number; byNeighbour: number }; windows?: { embedded: number; known: number } }
  | { type: 'embedded'; windows: Array<[string, Float32Array]> }
  | { type: 'error'; message: string }

// half the cores, at most 4: the notes model may be loading on the rest
const THREADS = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))

/** an uploaded file, already 16 kHz mono 16-bit PCM after a 44-byte header (audioUpload.ts), read as it streams */
async function* wavStream(file: string): AsyncGenerator<Float32Array> {
  let rest: Buffer = Buffer.alloc(0)
  for await (const bytes of createReadStream(file, { start: 44, highWaterMark: 1 << 16 }) as AsyncIterable<Buffer>) {
    const b = rest.length ? Buffer.concat([rest, bytes]) : bytes, n = b.length - (b.length % 2), out = new Float32Array(n / 2)
    for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 2) / 32768
    rest = b.subarray(n)
    if (out.length) yield out
  }
}

/**
 * The grouping's pruning levels, each in a thread of its own (this same file, started as a thread): seven
 * eigendecompositions side by side instead of one after another.
 */
const inThread = (affinity: number[][], p: number) => new Promise<Level>((resolve, reject) => {
  let thread: Worker
  try { thread = new Worker(new URL(import.meta.url), { workerData: { affinity, p } }) } catch (e) { reject(e); return }
  thread.once('message', resolve); thread.once('error', reject)
  thread.once('exit', code => { if (code) reject(new Error(`a grouping thread ended (${code})`)) })
})

if (!isMainThread) {
  const { affinity, p } = workerData as { affinity: number[][]; p: number }
  parentPort!.postMessage(spectral(affinity, p))
} else process.parentPort.on('message', ({ data }: { data: VoicesRequest | EmbedRequest }) => {
  const send = (e: VoicesEvent) => process.parentPort.postMessage(e)
  void (async () => {
    try {
      if ('embed' in data) {
        // one thread: the meeting is still being recorded and transcribed on the others
        const engine = sherpaEngine(data.embedding, 1)
        send({ type: 'embedded', windows: data.clips.map(([key, samples]) => [key, engine.embed(samples)]) })
        return
      }
      const engine = sherpaEngine(data.embedding, THREADS)
      const known = new Map(data.known ?? [])
      for (const [key, samples] of data.clips ?? []) if (!known.has(key)) known.set(key, engine.embed(samples))
      const audio = data.file.endsWith('.wav') ? wavStream(data.file) : helperDecode(data.helper, data.file)
      // a level whose thread can't be started or fails is worked out here instead, as before
      const level = (affinity: number[][], p: number) => inThread(affinity, p).catch(() => spectral(affinity, p))
      const { turns, voices, short, windows } = await voiceTurns(audio, data.spans, engine, seconds => send({ type: 'progress', seconds }), key => known.get(key), level)
      send({ type: 'result', turns, voices, short, windows })
    } catch (e) {
      send({ type: 'error', message: e instanceof Error ? e.message : String(e) })
    }
  })()
})
