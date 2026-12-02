import { afterEach, expect, it, vi } from 'vitest'
import { advanceAnnouncement } from '../src/renderer/src/announcementMotion'
function surface() {
  const animations: { frames: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }[] = []
  const element = { style: {}, parentElement: { style: {} }, querySelector: () => ({ offsetHeight: 72 }), animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = { frames, options, finished: Promise.resolve(), cancel: vi.fn() }; animations.push(animation); return animation
  } } as unknown as HTMLElement
  return { element, animations }
}
afterEach(() => vi.unstubAllGlobals())
it('widens the incoming card and rear edge together, with an opaque moving mask rather than blended text', async () => {
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '8' }))
  const [front, reveal, incoming, edge, advance] = [surface(), surface(), surface(), surface(), surface()]
  Object.assign(reveal.element, { parentElement: advance.element })
  const run = advanceAnnouncement(front.element, reveal.element, incoming.element, [edge.element], false)
  expect(advance.element.style.height).toBe('72px')
  expect(front.animations[0].options.duration).toBe(180)
  expect(reveal.animations[0].options.easing).toMatch(/^linear\(/)
  const samples = String(reveal.animations[0].options.easing).slice(7,-1).split(',').map(Number)
  expect(samples.every((value, index) => value >= 0 && value <= 1 && (!index || value >= samples[index-1]))).toBe(true)
  for (const part of [reveal, incoming, edge, advance]) expect(part.animations[0].options.duration).toBe(240)
  expect(incoming.animations[0].frames[0].transform).toBe('translateY(calc(100% - 8px))')
  expect(advance.animations[0].frames.map(frame => frame.transform)).toEqual(['scaleX(.94)', 'scaleX(1)'])
  expect(reveal.animations[0].frames.map(frame => frame.transform)).toEqual(['translateY(-100%)', 'translateY(0)'])
  for (const part of [reveal, incoming, advance]) for (const frame of part.animations[0].frames) expect(frame.opacity).toBeUndefined()
  expect(edge.animations[0].frames[0]).toEqual({ opacity: .72, transform: 'translateY(-8px) scaleX(.94)' })
  expect(edge.animations[0].frames[1]).toEqual({ opacity: 0, transform: 'translateY(0) scaleX(1)' })
  await run.finished; run.cancel()
  for (const part of [front, reveal, incoming, edge, advance]) expect(part.animations[0].cancel).toHaveBeenCalledOnce()
})
it('uses only an opacity cross-fade under reduced motion', async () => {
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '8' }))
  const [front, reveal, incoming, edge] = [surface(), surface(), surface(), surface()]
  await advanceAnnouncement(front.element, reveal.element, incoming.element, [edge.element], true).finished
  expect(front.animations[0].options.duration).toBe(180)
  expect(reveal.animations[0].options.duration).toBe(240)
  expect(incoming.animations).toHaveLength(0)
  for (const part of [front, reveal, edge]) for (const frame of part.animations[0].frames) expect(Object.keys(frame)).toEqual(['opacity'])
})
it('can dismiss the last card without an incoming surface', async () => {
  const front = surface(); await advanceAnnouncement(front.element, null, null, [], false).finished
  expect(front.animations).toHaveLength(1)
})
