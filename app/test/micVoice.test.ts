import { describe, expect, it } from 'vitest'
import { AUDIO_SPEAKER } from '../src/shared/audioUpload'
import { inRoom, isMine, micBlank, micVoice } from '../src/shared/micVoice'
import { transcriptSpeaker, turns } from '../src/shared/transcript'
import { speakerColor } from '../src/shared/speakerColors'
import { transcriptText } from '../src/main/notes/enhance'
import type { Segment } from '../src/main/store'

const seg = (track: 'me' | 'them', speaker: string | null, text = 'Made-up words here.', startMs = 0): Segment => ({ id: startMs, meetingId: 'm', track, startMs, endMs: startMs + 900, text, speaker } as Segment)

describe('whose line a mic line is', () => {
  it('as recorded it is the person\'s own', () => {
    expect(micBlank('me')).toBe(true); expect(micBlank(null)).toBe(true); expect(micBlank('Speaker 1')).toBe(false)
    expect(isMine(seg('me', 'me'))).toBe(true)
    expect(micVoice(seg('me', 'me'))).toBeNull()
  })
  it('a voice told apart in the room has its name, and is not the person', () => {
    expect(micVoice(seg('me', 'Speaker 2'))).toBe('Speaker 2')
    expect(isMine(seg('me', 'Dana Lund'))).toBe(false)
  })
  it('the other side of a call is never the person, whatever it is called', () => {
    expect(isMine(seg('them', null))).toBe(false)
    expect(micVoice(seg('them', 'Priya Nair'))).toBeNull()
    expect(micVoice(seg('me', AUDIO_SPEAKER))).toBeNull()
  })
})

describe('a room on one microphone', () => {
  it('is a meeting with next to nothing from a call', () => {
    expect(inRoom([seg('me', 'me'), seg('me', 'me')])).toBe(true)
    expect(inRoom([seg('me', 'me', 'one two three four five six seven eight nine ten eleven'), seg('them', null, 'hm')])).toBe(true)
    expect(inRoom([seg('me', 'me'), seg('them', null)])).toBe(false)
    expect(inRoom([seg('them', null)])).toBe(false)
    expect(inRoom([])).toBe(false)
  })
})

describe('how it reads', () => {
  it('in the transcript: You for the person, the name for another voice in the room', () => {
    expect(transcriptSpeaker(seg('me', 'me'))).toBe('You')
    expect(transcriptSpeaker(seg('me', 'Speaker 2'))).toBe('Speaker 2')
    expect(transcriptSpeaker(seg('them', null))).toBe('Them')
  })
  it('a new voice starts a new turn', () => {
    expect(turns([seg('me', 'Speaker 1', 'a', 0), seg('me', 'Speaker 1', 'b', 1000), seg('me', 'Speaker 2', 'c', 2000)]).map((t) => t.length)).toEqual([2, 1])
  })
  it('a voice in the room has a colour like a name on a call; the person has none', () => {
    const order = ['Speaker 1', 'Speaker 2']
    expect(speakerColor('me', 'Speaker 2', order)).toBe(1)
    expect(speakerColor('me', 'me', order)).toBeUndefined()
    expect(speakerColor('them', 'Speaker 1', order)).toBe(0)
  })
  it('in what the notes are written from', () => {
    expect(transcriptText([seg('me', 'Speaker 1', 'We ship Tuesday.', 0), seg('me', null, 'Good.', 1000), seg('me', 'me', 'Thanks.', 2000), seg('me', 'Dana Lund', 'Bye.', 3000)]))
      .toBe('Speaker 1: We ship Tuesday.\nYou: Good. Thanks.\nDana Lund: Bye.')
  })
})
