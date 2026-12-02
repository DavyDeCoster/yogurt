import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { AnnouncementCard, ImportAnnouncementArt, admitAnnouncements } from '../src/renderer/src/components/Announcements'
import { LOCALES, setLanguage } from '../src/shared/i18n'

it('uses an always-visible named dismiss, visual and translated import action in every locale', () => {
  for (const { id } of LOCALES) {
    setLanguage(id)
    const html = renderToStaticMarkup(createElement(AnnouncementCard, { item: { id: 'granola', title: 'Granola', body: 'Body', action: 'Import', art: createElement(ImportAnnouncementArt), open() {}, dismiss() {} }, dismiss() {} }))
    expect(html).toContain('announcement-art')
    expect(html).toContain('announcement-dismiss')
    expect(html).not.toContain('Dismiss {title}')
    const table = JSON.parse(readFileSync(new URL(`../src/shared/locales/${id}.json`, import.meta.url), 'utf8'))
    for (const key of ['Use Granola?', 'Announcements', 'Dismiss {title}', 'Imported']) expect(table[key]).toBeTruthy()
    expect(table['Dismiss {title}']).toContain('{title}')
  }
  setLanguage('en')
})
it('replaces the home banner and keeps the incoming card clipped over outgoing text', () => {
  const read = (name: string) => readFileSync(new URL('../src/renderer/src/' + name, import.meta.url), 'utf8')
  expect(read('screens/Home.tsx')).not.toContain('GranolaPrompt')
  expect(read('components/Workspace.tsx')).toContain('<Announcements')
  expect(read('components/FinishSetup.tsx')).toContain('onOpenChange?.(open && items.length > 0)')
  const css = read('announcements.css')
  expect(css).toMatch(/\.announcement-advance \{[^}]*overflow:hidden[^}]*\}/)
  expect(css).toMatch(/\.announcement-reveal \{[^}]*overflow:hidden[^}]*\}/)
  expect(css).toContain('--announcement-height:160px')
})

it('admits only two IDs per session and never refills from overflow after dismissal or eligibility changes', () => {
  const note = vi.spyOn(console, 'info').mockImplementation(() => {})
  const admitted = new Set<string>(), dropped = new Set<string>()
  const cards = ['real', 'media', 'plain', 'compact'].map(id => ({ id, title:id, body:'Body', action:'Open', open() {}, dismiss() {} }))
  expect(admitAnnouncements(admitted, dropped, cards).map(card => card.id)).toEqual(['real','media'])
  expect(admitAnnouncements(admitted, dropped, cards.slice(1)).map(card => card.id)).toEqual(['media'])
  expect(admitAnnouncements(admitted, dropped, cards.slice(2))).toEqual([])
  expect(note).toHaveBeenCalledTimes(2)
  note.mockRestore()
})
it('renders four distinct layouts with a working media affordance and compact inline action', () => {
  for (const layout of ['illustration', 'media', 'plain', 'compact'] as const) {
    const html = renderToStaticMarkup(createElement(AnnouncementCard, { item:{ id:layout, layout, title:'Title', body:'Body', action:'Open', art:'Artwork', open() {}, dismiss() {} }, dismiss() {} }))
    expect(html.includes('announcement-art"')).toBe(layout === 'illustration')
    expect(html.includes('announcement-media"')).toBe(layout === 'media')
    expect(html.includes('announcement-compact-icon')).toBe(layout === 'compact')
    expect(html.includes('<p>Body</p>')).toBe(layout !== 'compact')
    expect(html.includes('Artwork')).toBe(layout !== 'plain')
  }
})
