import { AUDIO_SPEAKER } from './audioUpload'

/**
 * A room heard on one microphone: nobody on a call, so everyone is on the mic's track. Its voices can be told apart
 * like the other side of a call (main/voices), and then a mic line carries a name: "Speaker 2". Until then, and on every call, a mic line is the person's own and reads "You".
 *
 * A mic line's speaker: 'me' as recorded (or nothing), or the name of another voice in the room. No words here are
 * shown to anyone, so the speech engine can load this file too.
 */

type Line = { track: string; speaker?: string | null }

/** a mic line nobody has put a name on: as recorded */
export const micBlank = (speaker: string | null | undefined): boolean => speaker == null || speaker === 'me'

/** The name on a mic line whose voice was told apart from the person's own; null for their own lines and the other side's */
export const micVoice = (l: Line): string | null =>
  l.track === 'me' && !micBlank(l.speaker) && l.speaker !== AUDIO_SPEAKER ? l.speaker! : null

/** the person's own line: on the mic, and not another voice in the room */
export const isMine = (l: Line): boolean => l.track === 'me' && micVoice(l) === null

/** under this share of the words from the computer's sound, nobody was on a call: a room heard on the mic (a standup had 1%) */
const ONE_MIC_SHARE = 0.1
const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length

/** Nothing (or next to nothing) came from a call: everyone was in the room, on the microphone */
export function inRoom(segments: Array<{ track: string; text: string }>): boolean {
  let me = 0, them = 0
  for (const s of segments) if (s.track === 'me') me += wordCount(s.text); else them += wordCount(s.text)
  return me > 0 && them < (me + them) * ONE_MIC_SHARE
}
