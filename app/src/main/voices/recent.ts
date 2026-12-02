/**
 * The last few minutes of one track as it is recorded (16 kHz mono, on meeting time), to cut windows of speech from
 * while the meeting goes on (precompute.ts). A copy: the recorder and transcription never wait on it.
 */

// the recorder's rate (run.ts RATE; not imported, so the main process doesn't load the grouping code with it)
const RATE = 16000
/** how much is kept: a round every five minutes, and a couple more for a round that ran late. What a skipped round
 * missed is listened to from the recording after the meeting instead */
export const KEEP_S = 420

export class RecentAudio {
  private buf: Float32Array
  /** meeting time of buf[0], in samples; filled: how much of buf holds audio */
  private from = 0
  private filled = 0
  constructor(seconds = KEEP_S) { this.buf = new Float32Array(Math.round(seconds * RATE)) }
  push(ms: number, samples: Float32Array) {
    const at = Math.round((ms / 1000) * RATE)
    // a jump in time (a pause, a restart, audio arriving out of order): start over rather than misplace it
    if (this.filled && (at < this.from + this.filled - RATE || at > this.from + this.filled + RATE)) this.filled = 0
    if (!this.filled) this.from = at
    // a little late or early: silence fills a small gap and an overlap is dropped, so every sample stays on its time
    const gap = at - (this.from + this.filled)
    if (gap > 0) this.append(new Float32Array(gap))
    this.append(gap < 0 ? samples.subarray(Math.min(samples.length, -gap)) : samples)
  }
  private append(samples: Float32Array) {
    const cap = this.buf.length
    const x = samples.length > cap ? samples.subarray(samples.length - cap) : samples
    if (samples.length > cap) { this.from += this.filled + samples.length - cap; this.filled = 0 }
    const over = this.filled + x.length - cap
    if (over > 0) { this.buf.copyWithin(0, over, this.filled); this.filled -= over; this.from += over }
    this.buf.set(x, this.filled)
    this.filled += x.length
  }
  /** the audio of a stretch, copied; null unless all of it is still here */
  slice(startMs: number, endMs: number): Float32Array | null {
    const a = Math.round((startMs / 1000) * RATE) - this.from, b = Math.round((endMs / 1000) * RATE) - this.from
    if (a < 0 || b > this.filled || b <= a) return null
    return this.buf.slice(a, b)
  }
}
