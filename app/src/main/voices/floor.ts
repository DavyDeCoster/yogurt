/**
 * A floor on how much speech a voice needs to be someone, for the pass after a meeting (run.ts). The grouping in
 * cluster.ts always offers at least two voices and splits further on little audio: two lines once came out as five
 * speakers. A wrong extra speaker is worse than one too few, so a voice with a few seconds or a single line is put
 * with the nearest voice that has enough. With plenty of speech nothing changes: on a 15-minute, three-voice room
 * recording every line kept the voice the grouping gave it.
 */

/** a voice is someone only with this much speech, over at least this many lines: less is noise, a cough, or a line with two people in it */
export const VOICE_MIN_MS = 8000
const VOICE_MIN_LINES = 2

const unit = (v: ArrayLike<number>): Float64Array => { let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; return Float64Array.from(v, x => x / n) }
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s }

/**
 * Voices with too little speech to be someone are put with the nearest voice that has enough; with none that has,
 * everything is one voice. lines: each line's voice, length and embedding. Returns each line's voice (0 = the one heard most) and
 * how many there are.
 */
export function foldSmall(lines: Array<{ voice: number; /** how long the line is */ ms: number; /** its embedding, any length */ emb: ArrayLike<number> }>): { voices: number[]; count: number } {
  if (!lines.length) return { voices: [], count: 0 }
  const heard = new Map<number, { ms: number; lines: number; sum: Float64Array }>()
  for (const l of lines) {
    const h = heard.get(l.voice) ?? { ms: 0, lines: 0, sum: new Float64Array(l.emb.length) }
    const e = unit(l.emb)
    h.ms += l.ms; h.lines++
    for (let i = 0; i < e.length; i++) h.sum[i] += e[i]
    heard.set(l.voice, h)
  }
  const real = [...heard].filter(([, h]) => h.ms >= VOICE_MIN_MS && h.lines >= VOICE_MIN_LINES).map(([v]) => v)
  if (!real.length) return { voices: lines.map(() => 0), count: 1 }
  real.sort((a, b) => heard.get(b)!.ms - heard.get(a)!.ms)
  const centres = real.map(v => unit(heard.get(v)!.sum))
  const voices = lines.map(l => {
    if (real.includes(l.voice)) return real.indexOf(l.voice)
    const e = unit(l.emb)
    let best = 0
    centres.forEach((c, i) => { if (dot(e, c) > dot(e, centres[best])) best = i })
    return best
  })
  return { voices, count: real.length }
}
