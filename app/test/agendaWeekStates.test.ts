import { readFileSync } from 'node:fs'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { Agenda } from '../src/renderer/src/components/Agenda'

vi.mock('../src/renderer/src/components/ScrollFade', () => ({ ScrollFade: ({ children }: { children: ReactNode }) => children }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn(), close: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const css = readFileSync(new URL('../src/renderer/src/workspace.css', import.meta.url), 'utf8')
const week = css.split('\n').filter(line => line.startsWith('.agenda-week')).join('\n')

it('layers a smaller hover fill over the persistent larger selection, keeping today solid', () => {
  const selected = '.agenda-week button[aria-pressed=true]:not([aria-current=date]) b::before { inset:-2.5px;border-radius:8px;background:var(--row-hover); }'
  const hover = '.agenda-week button:enabled:not([aria-current=date]):hover b::after { background:var(--row-hover); }'
  const today = '.agenda-week button[aria-current=date] b { color:var(--primary-ink);background:var(--primary); }'
  expect(week).toContain(selected)
  expect(week).toContain(hover)
  expect(week).toContain(today)
  expect(week).toContain('.agenda-week b::before,.agenda-week b::after { content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;pointer-events:none; }')
  expect(week).not.toMatch(/--accent|border-color/)
  expect(week.match(/background:/g)).toHaveLength(3)
  const styles = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
  expect(styles).toContain('--row-hover: color-mix(in srgb, var(--ink) 5%, transparent);')
})

it('keeps the day and numeral stationary, instant feedback, and the existing keyboard ring', () => {
  expect(week).toMatch(/\.agenda-week b \{[^}]*width:26px;height:26px;border-radius:6px; \}/)
  expect(week).not.toMatch(/\bborder:|transition:|animation:|transform:/)
  expect(css).toContain('.workspace button:focus-visible { outline:2px solid var(--focus);outline-offset:2px; }')
})

it.each([1, 2])('exposes today separately from the selected date (%i December)', selectedDay => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 1, 12))
  vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
  const html = renderToStaticMarkup(createElement(Agenda, {
    revision: 0, onStart: async () => {}, onOpen() {}, jumpTo: { at: +new Date(2026, 11, selectedDay) },
  }))
  const strip = html.match(/<div class="agenda-week"[^>]*>(.*?)<\/div>/)![1]
  const days = [...strip.matchAll(/<button([^>]+)>(.*?)<\/button>/g)]
  expect(days).toHaveLength(7)
  const today = days.find(([, , contents]) => contents.endsWith('<b>1</b>'))!
  const selected = days.find(([, , contents]) => contents.endsWith(`<b>${selectedDay}</b>`))!
  expect(today[1]).toContain('aria-current="date"')
  expect(today[1]).toContain(`aria-pressed="${selectedDay === 1}"`)
  expect(selected[1]).toContain('aria-pressed="true"')
  expect(days.filter(([, attrs]) => attrs.includes('aria-pressed="true"'))).toHaveLength(1)
})

it('never paints the hover layer on disabled upload dates', () => {
  const hoverRules = week.split('\n').filter(line => line.includes(':hover'))
  expect(hoverRules).toHaveLength(1)
  expect(hoverRules[0]).toContain('button:enabled:not([aria-current=date]):hover')
})
