import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AnnouncementCard, AnnouncementDeck, type Announcement } from '../src/renderer/src/components/Announcements'
import { advanceAnnouncement } from '../src/renderer/src/announcementMotion'
import { toasts } from '../src/renderer/src/components/TrashToast'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn(), useLayoutEffect: vi.fn() }))
vi.mock('react-dom', async original => ({ ...await original<typeof import('react-dom')>(), flushSync: (fn: () => void) => fn() }))
vi.mock('../src/renderer/src/announcementMotion', () => ({ advanceAnnouncement: vi.fn() }))
vi.mock('../src/renderer/src/components/TrashToast', () => ({ toasts: { add: vi.fn() } }))
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })
function pending() { let resolve!: () => void, reject!: (error: Error) => void; const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
function cards(dismiss: () => Promise<void>): Announcement[] { return ['granola', 'next'].map(id => ({ id, title: id, body: id, action: 'Open', art: null, open() {}, dismiss: id === 'granola' ? dismiss : () => {} })) }
function find(node: ReactNode): ReactElement<{ item: Announcement; dismiss(): Promise<void> }> {
 const el = node as ReactElement<{ children?: ReactNode }>
 if (el.type === AnnouncementCard) return el as never
 for (const child of [el.props?.children].flat(Infinity) as ReactNode[]) { if (!child || typeof child !== 'object') continue; try { return find(child) } catch {} }
 throw Error('Card missing')
}
function mount(initial: Announcement[]) {
 const states: unknown[] = [], refs: { current: unknown }[] = []
 const button = { focus: vi.fn() }, host = { contains: () => true, querySelector: () => button, querySelectorAll: () => [] }
 vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
 vi.stubGlobal('document', { activeElement: button, querySelector: () => button })
 let data = initial
 const render = (covered = false) => {
  let state = 0, ref = 0
  vi.mocked(useState).mockImplementation((value?: unknown): [unknown, (v: unknown) => void] => {
   const i = state++; if (!(i in states)) states[i] = value
   return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
  })
  vi.mocked(useRef).mockImplementation(value => refs[ref++] ??= { current: value })
  const tree = AnnouncementDeck({ cards: data, covered })
  refs[0].current = host
  return tree
 }
 return { render, replace: (next: Announcement[]) => { data = next }, button }
}
it('holds the departing card through the settings event, ignores a second dismiss, then advances and restores focus', async () => {
 const saved = pending(), moved = pending(), dismiss = vi.fn(() => saved.promise), cancel = vi.fn()
 vi.mocked(advanceAnnouncement).mockReturnValue({ finished: moved.promise.then(() => []), cancel })
 const all = cards(dismiss), app = mount(all)
 const click = find(app.render()).props.dismiss
 const finished = click(); click()
 expect(dismiss).toHaveBeenCalledTimes(1)
 app.replace(all.slice(1)); expect(find(app.render()).props.item.id).toBe('granola')
 saved.resolve(); await Promise.resolve()
 expect(advanceAnnouncement).toHaveBeenCalledOnce()
 moved.resolve(); await finished
 expect(find(app.render()).props.item.id).toBe('next')
 vi.mocked(useLayoutEffect).mock.calls.at(-1)![0]()
 expect(app.button.focus).toHaveBeenCalledOnce(); expect(cancel).toHaveBeenCalledOnce()
})
it('keeps the card when persistence fails and blocks dismissal while setup covers it', async () => {
 const saved = pending(), dismiss = vi.fn(() => saved.promise), app = mount(cards(dismiss))
 await find(app.render(true)).props.dismiss(); expect(dismiss).not.toHaveBeenCalled()
 const done = find(app.render()).props.dismiss(); saved.reject(Error('disk full')); await done
 expect(find(app.render()).props.item.id).toBe('granola')
 expect(toasts.add).toHaveBeenCalledOnce(); expect(advanceAnnouncement).not.toHaveBeenCalled()
})

it('does not steal focus back from a checklist opened during dismissal', async () => {
 const moved = pending(), app = mount(cards(async () => {}))
 vi.mocked(advanceAnnouncement).mockReturnValue({ finished: moved.promise.then(() => []), cancel: vi.fn() })
 const done = find(app.render()).props.dismiss(); await Promise.resolve()
 app.render(true); moved.resolve(); await done
 app.render(true); vi.mocked(useLayoutEffect).mock.calls.at(-1)![0]()
 expect(app.button.focus).not.toHaveBeenCalled()
})
