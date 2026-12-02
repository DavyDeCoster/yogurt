import { afterEach, expect, it, vi } from 'vitest'
import { RecordingTime } from '../src/renderer/src/components/RecordingTime'
import type { WidgetView } from '../src/shared/types'

const state = vi.hoisted(() => ({ time: '', cleanup: undefined as undefined | (() => void) }))
vi.mock('react', () => ({ useState: () => [state.time, (value: string) => { state.time = value }], useEffect: (run: () => undefined | (() => void)) => { state.cleanup = run() } }))
afterEach(() => { state.cleanup?.(); vi.useRealTimers() })
it('freezes recorded time while paused and resumes from the confirmed snapshot', () => {
  vi.useFakeTimers(); vi.setSystemTime(100_000)
  const view = { kind: 'recording', elapsedMs: 37_000, at: Date.now(), paused: true } as WidgetView
  RecordingTime({ view })
  expect(state.time).toBe('0:37'); expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(5_000)
  expect(state.time).toBe('0:37')
  RecordingTime({ view: { ...view, at: Date.now(), paused: undefined } })
  vi.advanceTimersByTime(1_000)
  expect(state.time).toBe('0:38')
})
