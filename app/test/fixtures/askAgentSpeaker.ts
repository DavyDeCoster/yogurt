import type { Store } from '../../src/main/store'
import type { Library } from '../../src/main/library/store'
import { chunkTranscript } from '../../src/main/library/chunks'

// Separate supplemental fixture so the forty original questions and expected facts remain unchanged.
export function seedSpeakerOnly(store: Store, library: Library) {
  const m = store.createMeeting({ title: 'Seat discussion', startedAt: new Date(2026, 10, 2, 12).getTime(), endedAt: new Date(2026, 10, 2, 13).getTime(), attendees: [], state: 'done', eventId: null, app: null })
  store.setNotes(m.id, { enhanced: 'Seat counts were discussed.' })
  store.addSegments([
    { meetingId: m.id, track: 'them', speaker: 'Oren Lake', text: 'Eighty dollars per seat for five seats.', startMs: 10000, endMs: 20000 },
    { meetingId: m.id, track: 'them', speaker: 'Tess Rowan', text: 'Thirty dollars per seat works for fifty seats.', startMs: 30000, endMs: 40000 },
    { meetingId: m.id, track: 'them', speaker: 'Tess Rowan', text: 'Nine hundred seats.', startMs: 50000, endMs: 60000, hidden: true },
  ])
  const lines = store.segments(m.id)
  library.setChunks(m.id, 'speaker-only-fixture', ['Oren Lake', 'Tess Rowan'], chunkTranscript(lines))
  return { meetingId: m.id, question: 'What did Tess say about seats?', facts: ['thirty', 'fifty'], speaker: 'Tess Rowan' }
}
