import { afterEach, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { MeetingRow } from '../src/renderer/src/components/MeetingRow'
import { NoteMenu } from '../src/renderer/src/components/NoteMenu'
import { RecordingMenuItems, type RecordingMenuActions } from '../src/renderer/src/components/RecordingMenuItems'
import { RecordingReturn } from '../src/renderer/src/components/RecordingReturn'
import type { WidgetView } from '../src/shared/types'

vi.mock('../src/renderer/src/motion', () => ({ usePopoverPresence: () => ({ value: 'button', props: {} }) }))
vi.mock('react-dom', async original => ({ ...await original<typeof import('react-dom')>(), createPortal: (node: unknown) => node }))
afterEach(() => vi.unstubAllGlobals())

it.each(['recording', 'paused', 'stopped'])('both meeting overflows put the applicable controls first (%s)', state => {
  vi.stubGlobal('document', { body: {} })
  const recording = state !== 'stopped', paused = state === 'paused'
  const actions: RecordingMenuActions | undefined = recording ? { paused, busy: false, pause: vi.fn(), stop: vi.fn() } : undefined
  const row = html(h(MeetingRow, { id: 'meeting', recording, paused, selected: false, targets: ['meeting'], busy: false, memberships: {}, onSelect: vi.fn(), onClick: vi.fn(), onTrash: vi.fn(), children: (_folders, more) => more }))
  const note = html(h(NoteMenu, { recordingActions: actions, recording, onRename: vi.fn(), onDelete: vi.fn(), generation: undefined, hasSummary: false, edited: false, rewriteOpen: false, setRewriteOpen: vi.fn(), onWriteAgain: vi.fn() }))
  for (const markup of [row, note]) {
    const items = [...markup.matchAll(/<button role="menuitem"[^>]*>(.*?)<\/button>/g)].map(match => match[1].replace(/<[^>]*>/g, ''))
    expect(items.slice(0, recording ? 2 : 1)).toEqual(recording ? [paused ? 'Resume' : 'Pause', 'Stop'] : [markup === row ? 'Select' : 'Rename'])
    expect(markup.includes('data-testid="meeting-recording-pause"')).toBe(recording)
    expect(markup.includes('data-testid="meeting-recording-stop"')).toBe(recording)
    if (recording) expect(markup).toContain(`data-icon="${paused ? 'Play' : 'Pause'}"`)
  }
})
it('disables pending pause and publishes pause before dismissing the menu', () => {
  const calls: string[] = []
  const props = { actions: { paused: false, busy: true, pause: () => calls.push('pause'), stop: (pointer: boolean) => calls.push(`stop:${pointer}`) }, close: () => { calls.push('close') } }
  const items = RecordingMenuItems(props)!.props.children
  expect(items[0].props.disabled).toBe(true)
  items[0].props.onClick(); items[1].props.onClick({ detail: 0 })
  expect(calls).toEqual(['pause', 'close', 'close', 'stop:false'])
})
it.each([false, true])('the return pill keeps its active styling and announces its state (paused=%s)', paused => {
  const view = { kind: 'recording', meetingId: 'meeting', title: 'Planning', elapsedMs: 37_000, at: 100, paused } as WidgetView
  const go = vi.fn(), button = RecordingReturn({ view, go })
  const markup = html(button)
  expect(markup).toContain('class="workspace-recording-link no-drag"')
  expect(markup).toContain(`aria-description="${paused ? 'Paused' : 'Recording'}"`)
  expect(markup).toContain('aria-label="Open Planning"')
  expect(markup).toContain(`<span data-on="${paused}"><svg`)
  button.props.onClick()
  expect(go).toHaveBeenCalledExactlyOnceWith('/note/meeting')
})
