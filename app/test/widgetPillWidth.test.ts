import { expect, it } from 'vitest'
import { widgetLayout, widgetSizedPill } from '../src/shared/widgetMorph'
import { widgetPillWidth } from '../src/renderer/src/windows/widgetMorph'

it('fits intrinsic content independently of open-row, timer and badge animation widths', () => {
  const item = (offsetWidth: number, excluded = false) => ({ offsetWidth, getBoundingClientRect() { return { width: this.offsetWidth } }, matches: () => excluded })
  const children = [item(24), item(15), item(0, true)]
  let badge: { offsetWidth: number; getBoundingClientRect(): { width: number } } | null = null
  const row = { children, querySelector: () => badge } as unknown as HTMLElement
  expect(widgetPillWidth(row)).toBe(79)
  children[2].offsetWidth = 45 // The same mounted clock midway through opening.
  expect(widgetPillWidth(row)).toBe(79)
  badge = { offsetWidth: 24, getBoundingClientRect() { return { width: this.offsetWidth } } }
  children.push(item(18, true)) // The badge container midway through its collapse.
  expect(widgetPillWidth(row)).toBe(128)
  children.push(item(18))
  expect(widgetPillWidth(row)).toBe(158)
  badge.offsetWidth = 30
  expect(widgetPillWidth(row)).toBe(164)
})

it.each([false, true])('fits the real SVG meter without HTMLElement.offsetWidth (muted %s)', muted => {
  const mark = { offsetWidth: 24, getBoundingClientRect: () => ({ width: 24 }), matches: () => false }
  // SVGElement has no offsetWidth; only its child strokes animate, not the meter viewport.
  const meter = { getBoundingClientRect: () => ({ width: 15 }), matches: () => false }
  const timer = { offsetWidth: 0, getBoundingClientRect: () => ({ width: 0 }), matches: () => true }
  const badge = muted ? { offsetWidth: 24, getBoundingClientRect: () => ({ width: 24 }) } : null
  const row = { children: [mark, meter, timer], querySelector: () => badge } as unknown as HTMLElement
  const measured = widgetPillWidth(row)
  expect(measured).toBe(muted ? 128 : 79)
  const layout = widgetLayout({ x: 500, y: 100, width: 79, height: 42 }, { x: 0, y: 0, width: 1200, height: 900 })
  const fitted = widgetSizedPill(layout, measured)
  expect(fitted.width).toBe(measured)
  expect(Number.isFinite(fitted.x)).toBe(true)
  expect(fitted.x + fitted.width).toBe(layout.pill.x + layout.pill.width)
})
