import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRecordingControls } from '../src/renderer/src/useRecordingControls'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], refs: [] as { current: unknown }[], state: 0, ref: 0 }))
vi.mock('react', () => ({
  useState: (initial: unknown) => {
    const i = hooks.state++
    if (!(i in hooks.values)) hooks.values[i] = initial
    return [hooks.values[i], (next: unknown) => { hooks.values[i] = next }]
  },
  useRef: (initial: unknown) => hooks.refs[hooks.ref++] ?? (hooks.refs[hooks.ref - 1] = { current: initial }),
}))
const setPaused = vi.fn(), get = vi.fn(), stop = vi.fn()
const render = (recording = true, paused = false) => {
  hooks.state = 0; hooks.ref = 0
  return useRecordingControls('meeting', recording, paused)
}
beforeEach(() => {
  hooks.values = []; hooks.refs = []; vi.clearAllMocks()
  setPaused.mockResolvedValue(true); get.mockResolvedValue({ id: 'meeting', paused: true })
  vi.stubGlobal('window', { yogurt: { meetings: { setPaused, get, stop } } })
})
afterEach(() => vi.unstubAllGlobals())

it.each([false, true])('pauses/resumes the existing session (paused=%s), and stops it through the shared action', async paused => {
  const controls = render(true, paused)
  await expect(controls.togglePause()).resolves.toEqual({ id: 'meeting', paused: true })
  expect(setPaused).toHaveBeenCalledExactlyOnceWith('meeting', !paused)
  expect(get).toHaveBeenCalledExactlyOnceWith('meeting')
  expect(render().pausing).toBe(false)
  expect(controls.stop()).toBe(true)
  expect(stop).toHaveBeenCalledExactlyOnceWith('meeting')
})
it('does not pause, resume or stop a finished meeting', async () => {
  const controls = render(false)
  await controls.togglePause(); expect(controls.stop()).toBe(false)
  expect(setPaused).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled(); expect(stop).not.toHaveBeenCalled()
})
it('ignores repeated pause requests while one is pending, but leaves Stop available', async () => {
  let finish!: (ok: boolean) => void
  setPaused.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = render().togglePause()
  expect(render().pausing).toBe(true)
  await render().togglePause(); render().stop()
  expect(setPaused).toHaveBeenCalledOnce(); expect(stop).toHaveBeenCalledOnce()
  finish(true); await pending
  expect(render().pausing).toBe(false)
})
it.each([false, true])('preserves failure feedback and permits retry (paused=%s)', async paused => {
  setPaused.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('unavailable'))
  for (let i = 0; i < 2; i++) {
    await render(true, paused).togglePause()
    expect(render(true, paused)).toMatchObject({ pausing: false, pauseFailed: paused ? 'resume' : 'pause' })
    expect(get).not.toHaveBeenCalled()
  }
  await render(true, paused).togglePause()
  expect(render(true, paused).pauseFailed).toBeNull()
  expect(get).toHaveBeenCalledOnce()
})
