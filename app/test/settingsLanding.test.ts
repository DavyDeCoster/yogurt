import { useEffect } from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { ImportSettings } from '../src/renderer/src/components/GranolaImport'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(value => [value,vi.fn()]), useRef: vi.fn(() => ({ current:null })), useEffect: vi.fn() }))
afterEach(() => vi.clearAllMocks())

it('expands and scrolls Import from its deep link, focusing the heading rather than flashing or focusing the button', () => {
  const tree = ImportSettings({ reveal:true })
  const [heading,group] = tree.props.children, [disclosure,panel] = group.props.children
  const focus = vi.fn(), scrollIntoView = vi.fn()
  heading.props.ref.current = { focus }
  tree.props.ref.current = { scrollIntoView }
  vi.mocked(useEffect).mock.calls.forEach(([effect]) => effect())
  expect(disclosure.props['aria-expanded']).toBe(true)
  expect(panel.props.hidden).toBe(false)
  expect(disclosure.props.className).not.toContain('settings-reveal')
  expect(disclosure.props.ref).toBeUndefined()
  expect(disclosure.props.tabIndex).toBeUndefined()
  expect(heading.props.tabIndex).toBe(-1)
  expect(focus).toHaveBeenCalledExactlyOnceWith({preventScroll:true})
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({block:'center',behavior:'instant'})
})
it('does not open or move focus for an ordinary Settings visit', () => {
  const tree = ImportSettings({ reveal:false }), [heading,group] = tree.props.children
  const focus = vi.fn(), scrollIntoView = vi.fn()
  heading.props.ref.current = { focus }; tree.props.ref.current = { scrollIntoView }
  vi.mocked(useEffect).mock.calls.forEach(([effect]) => effect())
  expect(group.props.children[0].props['aria-expanded']).toBe(false)
  expect(focus).not.toHaveBeenCalled();expect(scrollIntoView).not.toHaveBeenCalled()
})
it('removes all Settings reveal flashes and keeps keyboard focus styling distinct from heading landing', () => {
  const read = (file: string) => readFileSync(new URL('../src/renderer/src/'+file,import.meta.url),'utf8')
  for (const file of ['setup.css','screens/Settings.tsx','components/GranolaImport.tsx','components/SettingsSidebar.tsx','components/CalendarSettings.tsx']) expect(read(file)).not.toContain('settings-reveal')
  expect(read('screens/Settings.tsx')).toContain("focus !== 'calendar' && focus !== 'import') heading.current")
  const css=read('setup.css')
  expect(css).toContain('.settings-heading:focus,.settings-section-heading:focus { outline:none; }')
  expect(css).toContain('button.settings-row:focus-visible')
  expect(css).toContain('outline-offset:-2px')
  expect(read('components/GranolaImport.tsx')).toContain("Sign in to Granola and Yogurt brings in your meetings.")
})
it('uses the same flush disclosure geometry and theme hover tokens in light and dark', () => {
  const css=readFileSync(new URL('../src/renderer/src/setup.css',import.meta.url),'utf8')
  expect(css).toMatch(/\.settings-group \{[^}]*border:1px solid var\(--line\);border-radius:12px/)
  expect(css).toContain('.settings-disclosure { border-radius:0; }')
  expect(css).toContain('.settings-group>.settings-disclosure:first-child { border-start-start-radius:11px;border-start-end-radius:11px; }')
  expect(css).toContain('.settings-group>.settings-disclosure[aria-expanded=false] { border-end-start-radius:11px;border-end-end-radius:11px; }')
  expect(css).toContain('.settings-calendars,.settings-import { overflow:hidden; }')
  expect(css).toContain('button.settings-row { width:100%;text-align:start; }')
  expect(css).toMatch(/settings-disclosure\[aria-expanded=true\]\+\* > :first-child::before,[\s\S]*?settings-row:first-child::before \{ inset-inline:0; \}/)
  expect(css).toContain('button.settings-row:enabled:hover { --arrow-offset:2px;background-color:var(--row-hover); }')
  const theme=readFileSync(new URL('../src/renderer/src/styles.css',import.meta.url),'utf8')
  expect(theme).toMatch(/prefers-color-scheme:\s*dark/)
  expect(theme).toContain('--row-hover: color-mix(in srgb, var(--ink) 5%, transparent)')
  expect(theme.match(/--ink:/g)?.length).toBeGreaterThanOrEqual(2)
  expect(theme.match(/--line:/g)?.length).toBeGreaterThanOrEqual(2)
})
