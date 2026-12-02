import { clusterVoices, clusterVoicesWith, type Level } from './cluster'
import { foldSmall } from './floor'

/**
 * Telling the voices of a recording apart, on its own audio: what each stretch of speech sounds like (NVIDIA TitaNet,
 * 1.5 s windows), then who is who (cluster.ts). The stretches are the transcript's own lines of that side: they are
 * already cut where people pause, and a name goes on a line anyway. (A separate segmentation pass found the same
 * speakers at several times the cost: on a 57-minute call it ran at about the length of the call.)
 * Plain functions over the audio, so the utility process (worker.ts) and a check on a real meeting run the same steps.
 */

export const RATE = 16000
/** how often progress is told, in seconds of audio read (main.log says how far a long recording has got) */
const PROGRESS_S = 15
const WIN_S = 1.5, HOP_S = 0.75
/** a line shorter than this is not used to work out the voices: it is given to one of them afterwards (shortWindow) */
const MIN_SPAN_S = 0.5
/** what is listened to for such a line: up to this much around its middle. Its saved times are tighter than the speech
 * (a quick "Yeah, of course." is saved as a third of a second), so the quiet either side is taken in too */
export const SHORT_WIN_S = 1.2
/** with less audio than this there is no voice to hear: the line goes with the line next to it in time */
const SHORT_MIN_S = 0.3
/** lines this long or longer carry a clear enough voice to build the groups from (cluster.ts anchors) */
const ANCHOR_S = 2

export type Span = { startMs: number; endMs: number }
export type VoiceTurn = Span & { voice: number }
export type Engine = { embed(samples: Float32Array): Float32Array }

/** where the windows of a stretch start, in seconds */
function windowsOf(a: number, b: number): number[] {
  if (b - a <= WIN_S) return [a]
  const starts: number[] = []
  for (let t = a; t + WIN_S <= b + 1e-6; t += HOP_S) starts.push(t)
  if (b - (starts.at(-1)! + WIN_S) > 0.25) starts.push(b - WIN_S)
  return starts
}

/**
 * The audio to listen to for a line too short to work the voices out from: around its middle, never into the lines
 * either side of it (their speech is someone else's, or would decide it), always at least its own saved stretch.
 * lines: every line, sorted by start. Seconds: [from, to].
 */
export function shortWindow(lines: Span[], i: number): [number, number] {
  const l = lines[i], mid = (l.startMs + l.endMs) / 2000
  const before = i > 0 ? Math.min(lines[i - 1].endMs, l.startMs) / 1000 : 0
  const after = i + 1 < lines.length ? Math.max(lines[i + 1].startMs, l.endMs) / 1000 : Infinity
  return [Math.max(before, mid - SHORT_WIN_S / 2), Math.min(after, mid + SHORT_WIN_S / 2)]
}

/**
 * A voice for each short line, once the voices are known: the one its audio is nearest (centres: each voice's
 * average), or with too little audio to hear one in (emb null), the voice of the line nearest it in time.
 * Only with two or more voices: one voice is nobody to tell apart from.
 */
export function placeShort(short: Array<Span & { emb: ArrayLike<number> | null }>, turns: VoiceTurn[], centres: ArrayLike<number>[]): { turns: VoiceTurn[]; byVoice: number; byNeighbour: number } {
  if (centres.length < 2 || !turns.length) return { turns: [], byVoice: 0, byNeighbour: 0 }
  const cos = (a: ArrayLike<number>, b: ArrayLike<number>) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i] } return d / (Math.sqrt(x * y) || 1) }
  const gap = (s: Span, t: Span) => Math.max(0, s.startMs - t.endMs, t.startMs - s.endMs)
  let byVoice = 0, byNeighbour = 0
  const out = short.map((s) => {
    if (s.emb) {
      let best = 0
      centres.forEach((c, v) => { if (cos(s.emb!, c) > cos(s.emb!, centres[best])) best = v })
      byVoice++
      return { startMs: s.startMs, endMs: s.endMs, voice: best }
    }
    byNeighbour++
    return { startMs: s.startMs, endMs: s.endMs, voice: turns.reduce((a, t) => (gap(s, t) < gap(s, a) ? t : a)).voice }
  })
  return { turns: out, byVoice, byNeighbour }
}

/** how a window of audio is known: its start and end on meeting time, in ms */
export const windowKey = (a: number, b: number): string => `${Math.round(a * 1000)}-${Math.round(b * 1000)}`

/**
 * Every window of audio the pass listens to, for these lines: 1.5 s windows over each line long enough to work the
 * voices out from, and one window around each line too short for that. In time order. The same lines give the same
 * windows, so one embedded while the meeting was recorded (precompute.ts) is known again by its key afterwards.
 * span: the line (its place among the long ones, or -1 - its place among the short ones); slot: a long window's place
 * in the order the grouping sees them.
 */
export function planWindows(spans: Span[]) {
  const all = [...spans].sort((a, b) => a.startMs - b.startMs)
  const sorted = all.filter(s => s.endMs - s.startMs >= MIN_SPAN_S * 1000)
  const brief = all.flatMap((s, i) => (s.endMs - s.startMs >= MIN_SPAN_S * 1000 ? [] : [{ ...s, at: shortWindow(all, i), last: i === all.length - 1, emb: null as Float32Array | null }]))
  const long = sorted.flatMap((s, i) => windowsOf(s.startMs / 1000, s.endMs / 1000).map(a => [i, a, Math.min(s.endMs / 1000, a + WIN_S)] as const))
  const wanted = [
    ...long.map(([span, a, b], slot) => ({ span, a, b, slot, key: windowKey(a, b) })),
    ...brief.flatMap((b, i) => (b.at[1] - b.at[0] >= SHORT_MIN_S ? [{ span: -1 - i, a: b.at[0], b: b.at[1], slot: -1, key: windowKey(b.at[0], b.at[1]) }] : [])),
  ].sort((x, y) => x.a - y.a)
  return { sorted, brief, wanted, slots: long.length }
}

/**
 * A voice for each line, from a whole recording read piece by piece (16 kHz mono float32, on meeting time).
 * known: the embedding of a window worked out earlier, by its key. With every window known the recording is not read
 * at all. level: the grouping's pruning levels worked out side by side (cluster.ts clusterVoicesWith), where that can be.
 */
export async function voiceTurns(audio: AsyncIterable<Float32Array>, spans: Span[], engine: Engine, onProgress?: (seconds: number) => void, known?: (key: string) => Float32Array | undefined, level?: (affinity: number[][], p: number) => Promise<Level>): Promise<{ turns: VoiceTurn[]; voices: number; /** short lines given a voice afterwards: by their own audio, or by the line next to them */ short?: { byVoice: number; byNeighbour: number }; /** windows listened to now, and ones known from earlier */ windows?: { embedded: number; known: number } }> {
  const plan = planWindows(spans), { sorted, brief } = plan
  const slots: Array<{ span: number; emb: Float32Array } | undefined> = new Array(plan.slots)
  const put = (w: { span: number; slot: number }, emb: Float32Array) => { if (w.span < 0) brief[-1 - w.span].emb = emb; else slots[w.slot] = { span: w.span, emb } }
  let reused = 0, embedded = 0
  // what was listened to earlier is taken as it is; the rest is cut from the recording
  const wanted = plan.wanted.filter((w) => { const e = known?.(w.key); if (!e) return true; put(w, e); reused++; return false })

  // the audio kept: from where the next window starts; a window waits until the audio reaches its end
  let kept = new Float32Array(0), keptFrom = 0, next = 0, read = 0
  const take = (upTo: number) => {
    while (next < wanted.length && wanted[next].b <= upTo) {
      const w = wanted[next++]
      const from = Math.max(0, Math.floor(w.a * RATE) - keptFrom), to = Math.min(kept.length, Math.floor(w.b * RATE) - keptFrom)
      if (to - from < SHORT_MIN_S * RATE && w.span < 0) continue
      if (to <= from) continue
      put(w, engine.embed(kept.slice(from, to))); embedded++
    }
    // what no window still needs is let go
    const need = next < wanted.length ? Math.floor(wanted[next].a * RATE) : keptFrom + kept.length
    const drop = Math.min(kept.length, Math.max(0, need - keptFrom))
    if (drop) { kept = kept.slice(drop); keptFrom += drop }
  }
  let sinceProgress = 0
  if (wanted.length) for await (const part of audio) {
    const grown = new Float32Array(kept.length + part.length)
    grown.set(kept); grown.set(part, kept.length)
    kept = grown
    read += part.length / RATE
    take(read)
    if ((sinceProgress += part.length / RATE) >= PROGRESS_S) { sinceProgress = 0; onProgress?.(read) }
  }
  take(Infinity)
  onProgress?.(read)
  const windows = slots.filter((w): w is { span: number; emb: Float32Array } => !!w)
  if (!windows.length) return { turns: [], voices: 0 }

  // each line's own average of its windows
  const lineOf = (span: number) => {
    const mine = windows.filter(w => w.span === span), emb = new Float64Array(mine[0].emb.length)
    for (const w of mine) { const n = Math.hypot(...w.emb) || 1; for (let i = 0; i < emb.length; i++) emb[i] += w.emb[i] / n }
    return { ms: sorted[span].endMs - sorted[span].startMs, emb }
  }
  const heard = [...new Set(windows.map(w => w.span))]
  // the windows grouped (cluster.ts), each line with the voice most of its windows have, then voices with too little
  // speech to be someone put with the nearest that has enough (floor.ts)
  const anchors = windows.flatMap((w, i) => (sorted[w.span].endMs - sorted[w.span].startMs >= ANCHOR_S * 1000 ? [i] : []))
  const { count, labels } = level ? await clusterVoicesWith(windows.map(w => w.emb), anchors, level) : clusterVoices(windows.map(w => w.emb), anchors)
  const votes = new Map<number, number[]>()
  windows.forEach((w, i) => { const v = votes.get(w.span) ?? new Array(count).fill(0); v[labels[i]]++; votes.set(w.span, v) })
  const folded = foldSmall(heard.map(span => { const v = votes.get(span)!; return { ...lineOf(span), voice: v.indexOf(Math.max(...v)) } }))
  const turns: VoiceTurn[] = heard.map((span, i) => ({ ...sorted[span], voice: folded.voices[i] }))
  // the lines too short to go by get the voice they sound nearest to, so none is left over as nobody's
  const centres = Array.from({ length: folded.count }, (_, v) => {
    const sum = new Float64Array(windows[0].emb.length)
    heard.forEach((span, i) => { if (folded.voices[i] === v) { const e = lineOf(span).emb, n = Math.hypot(...e) || 1; for (let k = 0; k < sum.length; k++) sum[k] += e[k] / n } })
    return sum
  })
  const placed = placeShort(brief, turns, centres)
  return { turns: [...turns, ...placed.turns].sort((a, b) => a.startMs - b.startMs), voices: folded.count, short: { byVoice: placed.byVoice, byNeighbour: placed.byNeighbour }, windows: { embedded, known: reused } }
}
