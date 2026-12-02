import { readFileSync, renameSync, writeFileSync } from 'node:fs'

/**
 * The meetings whose voices were told apart, in a small file in the profile, each with the grouping it was done with
 * (index.ts VOICES_VERSION): each is done once without being asked, and again when the grouping has changed since.
 * Ids and numbers only. The file was a plain list of ids at first: those were done with grouping 1.
 */
export function passedMeetings(file: string) {
  const done = new Map<string, number>()
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(raw)) { for (const id of raw) if (typeof id === 'string') done.set(id, 1) }
    else if (raw && typeof raw === 'object') for (const [id, v] of Object.entries(raw)) if (typeof v === 'number') done.set(id, v)
  } catch { /* none told apart yet */ }
  return {
    /** the grouping a meeting was told apart with, or undefined when it never was */
    version: (id: string): number | undefined => done.get(id),
    add(id: string, version: number) {
      if (done.get(id) === version) return
      done.set(id, version)
      // write-then-rename, so a crash never leaves half a file
      try { writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries(done))); renameSync(file + '.tmp', file) } catch (e) { console.warn('voices: could not note that a meeting was told apart', e) }
    },
  }
}
