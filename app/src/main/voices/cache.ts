import { appendFileSync, readFileSync, rmSync } from 'node:fs'

/**
 * Windows embedded while a meeting was recorded (precompute.ts), kept in a file beside the meeting so a restart or a
 * recording carried on doesn't lose them. Only numbers worked out from the audio, never audio; the file goes when the
 * meeting has been told apart, and with the recording when that is deleted. A missing, cut-off or out-of-date file
 * only means those windows are listened to again from the recording.
 *
 * One record after another: the track (0 the mic, 1 the other side), the window's start and end in ms, how long the
 * embedding is, then its numbers.
 */
export type Track = 'me' | 'them'
export type Embedded = { track: Track; key: string; emb: Float32Array }

const HEAD = 11

export function encodeWindows(windows: Embedded[]): Buffer {
  const out: Buffer[] = []
  for (const w of windows) {
    const [a, b] = w.key.split('-').map(Number)
    const head = Buffer.alloc(HEAD)
    head.writeUInt8(w.track === 'me' ? 0 : 1, 0); head.writeUInt32LE(a, 1); head.writeUInt32LE(b, 5); head.writeUInt16LE(w.emb.length, 9)
    out.push(head, Buffer.from(new Uint8Array(w.emb.buffer, w.emb.byteOffset, w.emb.byteLength)))
  }
  return Buffer.concat(out)
}

/** every whole record; one cut off at the end (the app stopped mid-write) and anything after it is left out */
export function decodeWindows(buf: Buffer): Embedded[] {
  const out: Embedded[] = []
  for (let at = 0; at + HEAD <= buf.length;) {
    const track = buf.readUInt8(at), a = buf.readUInt32LE(at + 1), b = buf.readUInt32LE(at + 5), dim = buf.readUInt16LE(at + 9)
    const end = at + HEAD + dim * 4
    if (track > 1 || b <= a || !dim || end > buf.length) break
    const emb = new Float32Array(dim)
    for (let i = 0; i < dim; i++) emb[i] = buf.readFloatLE(at + HEAD + i * 4)
    out.push({ track: track === 0 ? 'me' : 'them', key: `${a}-${b}`, emb })
    at = end
  }
  return out
}

export const readWindows = (file: string): Embedded[] => { try { return decodeWindows(readFileSync(file)) } catch { return [] } }
export const appendWindows = (file: string, windows: Embedded[]) => { try { appendFileSync(file, encodeWindows(windows)) } catch (e) { console.warn('voices: could not keep what was listened to so far', e) } }
export const forgetWindows = (file: string) => { try { rmSync(file, { force: true }) } catch { /* nothing to remove */ } }
