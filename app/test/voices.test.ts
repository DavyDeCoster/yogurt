import { describe, expect, it } from 'vitest'
import { clusterVoices, clusterVoicesWith, kmeans, spectral } from '../src/main/voices/cluster'
import { nameVoices, voiceOfLines, type NamedLine } from '../src/main/voices/assign'
import { placeShort, shortWindow, voiceTurns, RATE, SHORT_WIN_S, type Engine } from '../src/main/voices/run'
import { foldSmall, VOICE_MIN_MS } from '../src/main/voices/floor'
import type { VoiceTurn } from '../src/main/voices/run'

/** a seeded stand-in for a voice: embeddings scattered around a direction of its own */
function voices(sizes: number[], spread = 0.35, dim = 64, seed = 7) {
  let s = seed
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5 }
  const centres = sizes.map(() => Array.from({ length: dim }, rnd))
  const emb: number[][] = [], truth: number[] = []
  sizes.forEach((n, v) => { for (let i = 0; i < n; i++) { emb.push(centres[v].map(c => c + rnd() * spread)); truth.push(v) } })
  return { emb, truth }
}
/** the same grouping, whatever numbers the groups got */
const sameGroups = (a: number[], b: number[]) => a.every((x, i) => a.every((y, j) => (x === y) === (b[i] === b[j])))

describe('clusterVoices', () => {
  it('finds how many voices there are without being told, and who is who', () => {
    for (const sizes of [[80, 60], [90, 70, 50], [60, 60, 50, 40, 30]]) {
      const { emb, truth } = voices(sizes)
      const r = clusterVoices(emb)
      expect(r.count).toBe(sizes.length)
      expect(sameGroups(r.labels, truth)).toBe(true)
    }
  })
  it('keeps one voice one speaker: the eigengap always offers two, alike groups are merged', () => {
    const { emb } = voices([150])
    expect(clusterVoices(emb).count).toBe(1)
  })
  it('numbers the voices by how much they are heard, the most first', () => {
    const { emb, truth } = voices([30, 120, 60])
    const r = clusterVoices(emb)
    expect(r.labels[truth.indexOf(1)]).toBe(0)
    expect(r.labels[truth.indexOf(2)]).toBe(1)
    expect(r.labels[truth.indexOf(0)]).toBe(2)
  })
  it('builds the groups from the anchors and puts everything else with the nearest', () => {
    const { emb, truth } = voices([70, 70])
    const anchors = emb.map((_, i) => i).filter(i => i % 3 !== 0)
    expect(sameGroups(clusterVoices(emb, anchors).labels, truth)).toBe(true)
  })
  it('comes out the same each time', () => {
    const { emb } = voices([50, 40, 30])
    expect(clusterVoices(emb)).toEqual(clusterVoices(emb))
  })
  it('with its levels worked out side by side the answer is the same, whatever order they finish in', async () => {
    for (const sizes of [[80, 60], [90, 70, 50], [150]]) {
      const { emb } = voices(sizes)
      let n = 0
      // later levels answer first
      const level = (affinity: number[][], p: number) => new Promise<ReturnType<typeof spectral>>((r) => setTimeout(() => r(spectral(affinity, p)), 20 - 2 * n++))
      expect(await clusterVoicesWith(emb, undefined, level)).toEqual(clusterVoices(emb))
    }
    expect(await clusterVoicesWith([], undefined, async () => { throw new Error('not asked') })).toEqual({ count: 0, labels: [] })
  })
  it('handles nothing and almost nothing', () => {
    expect(clusterVoices([])).toEqual({ count: 0, labels: [] })
    expect(clusterVoices([[1, 0], [0.9, 0.1]]).count).toBe(1)
  })
})

describe('kmeans', () => {
  it('splits plainly separate points', () => {
    const labels = kmeans([[0, 0], [0, 1], [10, 10], [10, 11]], 2)
    expect(labels[0]).toBe(labels[1]); expect(labels[2]).toBe(labels[3]); expect(labels[0]).not.toBe(labels[2])
  })
})

const line = (id: number, startMs: number, endMs: number, speaker: string | null = null): NamedLine => ({ id, startMs, endMs, speaker })
const turn = (startMs: number, endMs: number, voice: number): VoiceTurn => ({ startMs, endMs, voice })

describe('voiceOfLines', () => {
  it('gives each line the voice heard most over it, and none where no turn covers it', () => {
    const v = voiceOfLines([line(1, 0, 1000), line(2, 1000, 3000), line(3, 9000, 9500)], [turn(0, 1200, 0), turn(1200, 3000, 1)])
    expect([...v]).toEqual([[1, 0], [2, 1], [3, null]])
  })
})

describe('nameVoices', () => {
  const turns = [turn(0, 10_000, 0), turn(10_000, 20_000, 1), turn(20_000, 30_000, 0), turn(30_000, 40_000, 2)]
  const lines = [line(1, 0, 4000), line(2, 5000, 9000), line(3, 11_000, 19_000), line(4, 21_000, 29_000), line(5, 31_000, 39_000)]

  it('labels the voices Speaker 1, 2, 3, the one heard most first', () => {
    expect(nameVoices(lines, turns, 3)).toEqual([
      { id: 1, speaker: 'Speaker 1' }, { id: 2, speaker: 'Speaker 1' }, { id: 3, speaker: 'Speaker 2' },
      { id: 4, speaker: 'Speaker 1' }, { id: 5, speaker: 'Speaker 3' },
    ])
  })
  it('never changes a line that has a name: the call app\'s, or an earlier label', () => {
    const named = nameVoices([{ ...lines[0], speaker: 'Ahmed' }, ...lines.slice(1)], turns, 3)
    expect(named.find(n => n.id === 1)).toBeUndefined()
  })
  it('carries a name over to the rest of its voice when most of that voice\'s named lines have it', () => {
    const t = [turn(0, 100_000, 0), turn(100_000, 200_000, 1)]
    const ls = [...[0, 1, 2].map(i => line(i, i * 10_000, i * 10_000 + 5000, 'Sara')), line(9, 50_000, 55_000), line(10, 150_000, 155_000)]
    expect(nameVoices(ls, t, 2)).toEqual([{ id: 9, speaker: 'Sara' }, { id: 10, speaker: 'Speaker 1' }])
  })
  describe('a name carried over to the rest of its voice', () => {
    const t = [turn(0, 100_000, 0), turn(100_000, 200_000, 1)]
    /** voice 0: lines with these names, then two with none (ids 90, 91); voice 1: one line with none (id 99) */
    const meeting = (names: string[]) => [
      ...names.map((n, i) => line(i, i * 1000, i * 1000 + 900, n)),
      line(90, 50_000, 55_000), line(91, 60_000, 65_000), line(99, 150_000, 155_000),
    ]
    const carried = (names: string[]) => nameVoices(meeting(names), t, 2).find(n => n.id === 90)?.speaker
    it('needs at least three lines with the name', () => {
      expect(carried(['Sara', 'Sara'])).toBe('Speaker 1')
      expect(carried(['Sara', 'Sara', 'Sara'])).toBe('Sara')
    })
    it('not when another name has a real share of the voice: two people may have been put together', () => {
      // three of four is most of them, but one in four being Ahmed is too many to call the voice Sara
      expect(carried(['Sara', 'Sara', 'Sara', 'Ahmed'])).toBe('Speaker 1')
      expect(carried(['Sara', 'Sara', 'Sara', 'Sara', 'Ahmed'])).toBe('Speaker 1')
      expect(carried(['Sara', 'Sara', 'Sara', 'Sara', 'Sara', 'Sara', 'Ahmed', 'Ahmed'])).toBe('Speaker 1')
    })
    it('a stray line with another name in a long run of one name does not stop it', () => {
      expect(carried([...new Array<string>(9).fill('Sara'), 'Ahmed'])).toBe('Sara')
    })
    it('not when no name has most of the lines', () => {
      expect(carried(['Sara', 'Sara', 'Sara', 'Ahmed', 'Ahmed', 'Ahmed'])).toBe('Speaker 1')
    })
    it('the lines that had a name keep it, whatever their voice got', () => {
      const ls = meeting(['Sara', 'Sara', 'Sara', 'Ahmed'])
      const named = nameVoices(ls, t, 2)
      expect(named.map(n => n.id).sort((a, b) => a - b)).toEqual([90, 91, 99])
    })
    it('a voice label from an earlier pass carries over like a name (a meeting recorded on)', () => {
      expect(carried(['Speaker 2', 'Speaker 2', 'Speaker 2'])).toBe('Speaker 2')
    })
  })
  it('numbers new voices after the labels already used (a resumed meeting)', () => {
    const named = nameVoices([{ ...lines[2], speaker: 'Speaker 4' }, lines[4]], turns, 3)
    expect(named).toEqual([{ id: 5, speaker: 'Speaker 5' }])
  })
  it('leaves a lone voice with nothing named as Them', () => {
    expect(nameVoices([line(1, 0, 4000), line(2, 5000, 9000)], [turn(0, 10_000, 0)], 1)).toEqual([])
  })
})

describe('voiceTurns', () => {
  it('reads the audio in pieces, embeds each line in windows, and gives each line a voice', async () => {
    // two "voices": a line a second; the embedding says which half of the minute the window is in
    const engine: Engine = { embed: samples => Float32Array.from(samples[0] > 0 ? [1, 0.02, 0] : [0, 0.02, 1]) }
    const spans = Array.from({ length: 60 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900 }))
    async function* audio() {
      const a = new Float32Array(30 * RATE).fill(0.5), b = new Float32Array(30 * RATE).fill(-0.5)
      yield a.subarray(0, 7 * RATE); yield a.subarray(7 * RATE); yield b
    }
    const r = await voiceTurns(audio(), spans, engine)
    expect(r.voices).toBe(2)
    expect(r.turns).toHaveLength(60)
    expect(new Set(r.turns.slice(0, 30).map(t => t.voice)).size).toBe(1)
    expect(r.turns[0].voice).not.toBe(r.turns[59].voice)
  })
  it('gives no voice to a line too short to hear one in', async () => {
    const engine: Engine = { embed: () => Float32Array.from([1, 0, 0]) }
    async function* audio() { yield new Float32Array(5 * RATE).fill(0.1) }
    const r = await voiceTurns(audio(), [{ startMs: 0, endMs: 300 }], engine)
    expect(r).toEqual({ turns: [], voices: 0 })
  })
})

describe('a voice needs enough speech to be someone', () => {
  const span = (voice: number, ms: number, emb: number[]) => ({ voice, ms, emb })
  it('two lines are never five speakers: with no voice that has enough, everything is one voice', () => {
    expect(foldSmall([span(0, 6000, [1, 0]), span(3, 5000, [0, 1])])).toEqual({ voices: [0, 0], count: 1 })
    expect(foldSmall([])).toEqual({ voices: [], count: 0 })
  })
  it('a voice with a few seconds, or a single line, goes to the nearest voice that has enough', () => {
    const r = foldSmall([
      span(0, 6000, [1, 0]), span(0, 6000, [1, 0.1]), span(1, 5000, [0, 1]), span(1, 5000, [0.1, 1]),
      span(2, 3000, [0.9, 0.3]), span(3, 20_000, [0.2, 1]),
    ])
    // voice 2 (3 s) is nearest voice 0; voice 3 is long but one line, nearest voice 1
    expect(r.count).toBe(2)
    expect(r.voices).toEqual([0, 0, 1, 1, 0, 1])
  })
  it('voices that have enough are kept, the one heard most first', () => {
    const r = foldSmall([span(5, 4000, [1, 0]), span(5, 4000, [1, 0]), span(7, 9000, [0, 1]), span(7, 9000, [0, 1])])
    expect(r).toEqual({ voices: [1, 1, 0, 0], count: 2 })
    expect(VOICE_MIN_MS).toBe(8000)
  })
  it('the pass after a meeting uses it: a two-line recording stays one voice', async () => {
    // an embedding that differs from window to window, as little audio in a room does
    let n = 0
    const engine: Engine = { embed: () => { n++; return Float32Array.from([Math.cos(n * 1.3), Math.sin(n * 1.3), Math.cos(n * 0.7)]) } }
    async function* audio() { yield new Float32Array(14 * RATE).fill(0.1) }
    const r = await voiceTurns(audio(), [{ startMs: 0, endMs: 6000 }, { startMs: 7000, endMs: 13_000 }], engine)
    expect(r.voices).toBe(1)
    expect(r.turns.map(t => t.voice)).toEqual([0, 0])
  })
})

describe('with plenty of speech the floor changes nothing', () => {
  it('every line keeps the voice the grouping gave it, only numbered by how much each is heard', () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({ voice: [4, 9, 4, 2][i % 4], ms: 4000, emb: [[1, 0, 0], [0, 1, 0], [1, 0, 0], [0.6, 0.6, 0.5]][i % 4] }))
    const r = foldSmall(lines)
    expect(r.count).toBe(3)
    expect(r.voices).toEqual(Array.from({ length: 30 }, (_, i) => [0, 1, 0, 2][i % 4]))
  })
})

describe('lines too short to work the voices out from still get one', () => {
  const span = (startMs: number, endMs: number) => ({ startMs, endMs })
  it('what is listened to: around the line\'s middle, wider than its saved times, never into the lines either side', () => {
    const lines = [span(0, 4000), span(6000, 6300), span(9000, 12_000)]
    // room either side: the full width around the middle
    expect(shortWindow(lines, 1)).toEqual([6.15 - SHORT_WIN_S / 2, 6.15 + SHORT_WIN_S / 2])
    // the line before ends just ahead of it: not a sample of that line is taken
    expect(shortWindow([span(0, 5900), span(6000, 6300), span(9000, 12_000)], 1)[0]).toBe(5.9)
    expect(shortWindow([span(0, 4000), span(6000, 6300), span(6400, 9000)], 1)[1]).toBe(6.4)
    // squeezed from both sides it is still its own saved stretch
    expect(shortWindow([span(0, 6000), span(6000, 6300), span(6300, 9000)], 1)).toEqual([6, 6.3])
    // the first and the last line
    expect(shortWindow([span(100, 400)], 0)).toEqual([0, 0.25 + SHORT_WIN_S / 2])
  })
  const turns = [{ ...span(0, 4000), voice: 0 }, { ...span(5000, 9000), voice: 1 }, { ...span(20_000, 24_000), voice: 0 }]
  const centres = [[1, 0, 0], [0, 1, 0]]
  it('each goes to the voice its audio is nearest', () => {
    const r = placeShort([{ ...span(4200, 4500), emb: [0.2, 0.9, 0.1] }, { ...span(9500, 9800), emb: [0.8, 0.3, 0] }], turns, centres)
    expect(r.turns.map(t => t.voice)).toEqual([1, 0])
    expect(r).toMatchObject({ byVoice: 2, byNeighbour: 0 })
  })
  it('with too little audio to hear a voice in, it goes with the line nearest it in time', () => {
    const r = placeShort([{ ...span(9100, 9200), emb: null }, { ...span(19_000, 19_100), emb: null }], turns, centres)
    expect(r.turns.map(t => t.voice)).toEqual([1, 0])
    expect(r).toMatchObject({ byVoice: 0, byNeighbour: 2 })
  })
  it('with one voice there is nobody to tell it apart from: it stays as it is', () => {
    expect(placeShort([{ ...span(4200, 4500), emb: [1, 0, 0] }], turns, [[1, 0, 0]])).toEqual({ turns: [], byVoice: 0, byNeighbour: 0 })
  })
  it('the pass after a meeting: short lines are left out of the grouping, then every one of them gets a voice', async () => {
    // a minute of one voice, then a minute of another; a quick word from each inside the other's minute
    const engine: Engine = { embed: samples => Float32Array.from(samples[Math.floor(samples.length / 2)] > 0 ? [1, 0.02, 0] : [0, 0.02, 1]) }
    const long = Array.from({ length: 40 }, (_, i) => ({ startMs: i * 3000, endMs: i * 3000 + 2000 }))
    const quick = [{ startMs: 8400, endMs: 8700 }, { startMs: 68_400, endMs: 68_650 }]
    async function* audio() {
      const x = new Float32Array(120 * RATE)
      x.fill(0.5, 0, 60 * RATE); x.fill(-0.5, 60 * RATE)
      // the quick words: the other voice, for half a second around the saved times
      x.fill(-0.5, 8.3 * RATE, 8.8 * RATE); x.fill(0.5, 68.3 * RATE, 68.8 * RATE)
      yield x.subarray(0, 50 * RATE); yield x.subarray(50 * RATE)
    }
    const r = await voiceTurns(audio(), [...long, ...quick], engine)
    expect(r.voices).toBe(2)
    expect(r.turns).toHaveLength(42)
    expect(r.short).toEqual({ byVoice: 2, byNeighbour: 0 })
    const of = (startMs: number) => r.turns.find(t => t.startMs === startMs)!.voice
    expect(of(8400)).toBe(of(60_000)); expect(of(8400)).not.toBe(of(6000))
    expect(of(68_400)).toBe(of(0)); expect(of(68_400)).not.toBe(of(66_000))
    // and the long lines have the voices they would have had without them
    const alone = await voiceTurns(audio(), long, engine)
    expect(r.turns.filter(t => t.endMs - t.startMs >= 500)).toEqual(alone.turns)
  })
  it('one voice in the recording: short lines get none, as before', async () => {
    const engine: Engine = { embed: () => Float32Array.from([1, 0, 0]) }
    async function* audio() { yield new Float32Array(40 * RATE).fill(0.1) }
    const r = await voiceTurns(audio(), [...Array.from({ length: 10 }, (_, i) => ({ startMs: i * 3000, endMs: i * 3000 + 2000 })), { startMs: 2300, endMs: 2600 }], engine)
    expect(r.voices).toBe(1)
    expect(r.turns).toHaveLength(10)
  })
})

describe('filling in a meeting told apart before', () => {
  const t = [turn(0, 10_000, 0), turn(10_000, 20_000, 1), turn(20_000, 30_000, 2)]
  it('lines with no name take the name most of their voice has, even from one line; a voice with no name is left alone', () => {
    const ls = [line(1, 0, 4000, 'Speaker 1'), line(2, 5000, 5300), line(3, 11_000, 15_000, 'Dana Lund'), line(4, 16_000, 16_300), line(5, 21_000, 21_300)]
    expect(nameVoices(ls, t, 3, { fill: true })).toEqual([{ id: 2, speaker: 'Speaker 1' }, { id: 4, speaker: 'Dana Lund' }])
  })
  it('never a line that has a name, and never a new number', () => {
    const ls = [line(1, 0, 4000, 'Speaker 1'), line(2, 5000, 9000, 'Speaker 2'), line(3, 11_000, 15_000), line(4, 21_000, 25_000)]
    expect(nameVoices(ls, t, 3, { fill: true })).toEqual([])
  })
})
