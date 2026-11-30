import type { Power } from './power'
import type { Meeting } from './store'
import type { TranscriptionTiming } from '../shared/types'

/**
 * Unplugged during a call recorded with During the call when plugged in: live transcription stops for the rest of it
 * (the widget and the note say why) and its recording finishes the transcript after it. Plugging in again doesn't
 * restart live transcription. Either way, the after-call queue looks again at what waits for the charger.
 */
export function hookBatteryTranscription(d: {
  power: Pick<Power, 'onChange'>
  timing: () => TranscriptionTiming
  active: () => Meeting | null
  stopLive: (id: string) => boolean
  defer: (id: string) => unknown
  queue: { powerChanged(): void }
}): () => void {
  return d.power.onChange((battery) => {
    const m = d.active()
    if (battery && m?.state === 'recording' && !m.transcriptionDeferred && d.timing() === 'live-on-power') {
      d.stopLive(m.id)
      d.defer(m.id)
    }
    d.queue.powerChanged()
  })
}
