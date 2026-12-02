import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createTracerSchedule, TRACER_DELAY_MS, TRACER_LAP_MS, type TracerState } from '../src/shared/askTracer'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())
const idle: TracerState = { hasText: false, reduced: false, hidden: false }
const setup = (initial = idle) => {
  const play = vi.fn(() => TRACER_LAP_MS), stop = vi.fn()
  const schedule = createTracerSchedule(initial, play, stop)
  return { ...schedule, play, stop }
}

it('plays once after opening and leaves no idle timer or replay on updates', () => {
  const s = setup()
  vi.advanceTimersByTime(TRACER_DELAY_MS - 1)
  s.update(idle)
  expect(s.play).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(s.play).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(TRACER_LAP_MS - 1)
  expect(s.stop).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(s.stop).toHaveBeenCalledOnce()
  for (let i = 0; i < 10; i++) { s.update(idle); vi.advanceTimersByTime(8000) }
  expect(s.play).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  s.dispose()
})

it.each(['hasText', 'reduced', 'hidden'] as const)('suppresses opening with %s and never replays when it clears', flag => {
  const s = setup({ ...idle, [flag]: true })
  vi.advanceTimersByTime(TRACER_DELAY_MS)
  s.update(idle)
  vi.advanceTimersByTime(60000)
  expect(s.play).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
  s.dispose()
})

it.each(['reduced', 'hidden'] as const)('stops a running opening immediately on %s, without resuming', flag => {
  const s = setup()
  vi.advanceTimersByTime(TRACER_DELAY_MS)
  s.update({ ...idle, [flag]: true })
  expect(s.stop).toHaveBeenCalledOnce()
  s.update(idle)
  vi.advanceTimersByTime(60000)
  expect(s.play).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  s.dispose()
})

it.each(['hasText', 'reduced', 'hidden'] as const)('cancels a pending opening on %s even if cleared before its deadline', flag => {
  const s = setup()
  vi.advanceTimersByTime(TRACER_DELAY_MS / 2)
  s.update({ ...idle, [flag]: true }); s.update(idle)
  vi.advanceTimersByTime(60000)
  expect(s.play).not.toHaveBeenCalled()
  s.dispose()
})

it('finishes the original duration through typing and clearing, without restarting', () => {
  const s = setup()
  s.play.mockReturnValueOnce(550)
  vi.advanceTimersByTime(TRACER_DELAY_MS + 200)
  s.update({ ...idle, hasText: true }); s.update(idle)
  vi.advanceTimersByTime(349)
  expect(s.stop).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(s.stop).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(60000)
  expect(s.play).toHaveBeenCalledOnce()
  s.dispose()
})

it.each([TRACER_DELAY_MS / 2, TRACER_DELAY_MS + 100, TRACER_DELAY_MS + TRACER_LAP_MS])('disposes on close at %s ms and gets exactly one new lap on reopen', elapsed => {
  const first = setup()
  vi.advanceTimersByTime(elapsed)
  first.dispose(); first.update(idle)
  expect(vi.getTimerCount()).toBe(0)
  const next = setup()
  vi.advanceTimersByTime(TRACER_DELAY_MS)
  expect(next.play).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(60000)
  expect(next.play).toHaveBeenCalledOnce()
  next.dispose()
  expect(vi.getTimerCount()).toBe(0)
})
