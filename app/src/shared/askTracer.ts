export const TRACER_LAP_MS = 750
// The ⌘J panel finishes opening in 180ms; the flare starts a short beat after it settles.
export const TRACER_DELAY_MS = 300

export type TracerState = { hasText: boolean; reduced: boolean; hidden: boolean }

/** One opening lap per mounted composer, never an idle reminder. */
export function createTracerSchedule(initial: TracerState, play: () => number, stop: () => void) {
  let running = false, finished = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => { clearTimeout(timer); timer = undefined; finished = true; running = false; stop() }
  const update = (state: TracerState) => {
    if (finished) return
    // Typing may finish the opening lap, but reduced motion and hiding stop it immediately.
    if (running && !state.reduced && !state.hidden) return
    if (state.hasText || state.reduced || state.hidden) cancel()
    else if (timer === undefined) timer = setTimeout(() => {
      running = true
      timer = setTimeout(cancel, play())
    }, TRACER_DELAY_MS)
  }
  update(initial)
  return { update, dispose: cancel }
}
