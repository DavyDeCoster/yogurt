import { useEffect, useMemo, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { AgentActivity } from '../src/renderer/src/components/AgentActivity'
import { THINKING_WORDS } from '../src/shared/agentAskStep'
import { useThinkingWord } from '../src/renderer/src/useThinkingWord'
import { useAnswerReveal } from '../src/renderer/src/useAnswerReveal'
import { useReducedMotion } from '../src/renderer/src/motion'
import type { ConversationTurn } from '../src/shared/types'

vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn(), useMemo: vi.fn() }))
vi.mock('../src/renderer/src/motion', () => ({ useReducedMotion: vi.fn(() => false) }))
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals() })

// Follow the hook lifecycle without a browser or graphics backend.
function harness<T>(draw: () => T) {
  const slots: unknown[] = [], effects: Array<{ deps?: readonly unknown[]; cleanup?: (() => void) | void }> = []
  let index = 0, effectIndex = 0
  return {
    render() {
      index = effectIndex = 0
      vi.mocked(useMemo).mockImplementation(fn => fn())
      vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (value: unknown) => void] => {
        const i = index++
        if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
        return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
      })
      vi.mocked(useRef).mockImplementation((value: unknown) => {
        const i = index++
        if (!(i in slots)) slots[i] = { current: value }
        return slots[i] as { current: unknown }
      })
      const pending: Array<() => void> = []
      vi.mocked(useEffect).mockImplementation((effect, deps) => {
        const i = effectIndex++, old = effects[i]
        if (!old || !deps || deps.some((dep, n) => dep !== old.deps?.[n])) pending.push(() => {
          old?.cleanup?.(); effects[i] = { deps, cleanup: effect() }
        })
      })
      const result = draw()
      pending.forEach(effect => effect())
      return result
    },
    unmount() { effects.forEach(effect => effect.cleanup?.()) },
  }
}

it.each(['done', 'failed', 'stopped'] as const)('keeps a live timer and thinking after a completed read, then stops on %s and unmount', status => {
  vi.useFakeTimers(); vi.setSystemTime(10000)
  const turn: ConversationTurn = { id: 1, question: '', answer: '', status: 'answering', sources: [], startedAt: 10000,
    steps: [{ kind: 'summary', title: 'Lantern planning', call: { id: '1', name: 'get_summary', status: 'done', startedAt: 10000, durationMs: 500, needsApproval: false } }] }
  const view = harness(() => renderToStaticMarkup(AgentActivity({ turn, onSource() {} })))
  expect(view.render()).toContain('Thinking…')
  vi.advanceTimersByTime(6999)
  expect(view.render()).toContain('Thinking…')
  vi.advanceTimersByTime(1)
  let html = view.render()
  expect(THINKING_WORDS.some(word => html.includes(word))).toBe(true); expect(html).toContain('7 sec')
  expect(html).toContain('Read the summary of Lantern planning.')
  expect(html).toContain('aria-hidden="true">7 sec')
  expect(html).not.toContain('role="status">Thinking… · 7 sec')
  turn.answer = 'The first words'
  expect(view.render()).toContain('Writing the answer…')
  turn.status = status; turn.steps![0].runDurationMs = 4700
  html = view.render()
  expect(html).toContain('4.7 sec'); expect(html).not.toContain('class="chat-step"')
  expect(vi.getTimerCount()).toBe(0)
  turn.status = 'answering'; view.render(); expect(vi.getTimerCount()).toBe(1)
  view.unmount(); expect(vi.getTimerCount()).toBe(0)
})

it('continues word release for a buffered answer and flushes saved answers, stops and reduced motion', () => {
  vi.useFakeTimers()
  let text = '', live = true, done = false
  const sources: [] = []
  const view = harness(() => useAnswerReveal(text, live, done, sources))
  expect(view.render().limit).toBe(0)
  text = 'The paper guide is ready.'; live = false; done = true
  expect(view.render().limit).toBe(0)
  vi.advanceTimersByTime(74); expect(view.render().limit).toBe(0)
  vi.advanceTimersByTime(1); expect(view.render().limit).toBe(1)
  vi.advanceTimersByTime(300)
  expect(view.render().limit).toBe(5); expect(vi.getTimerCount()).toBe(0)
  view.unmount()
  const reopened = harness(() => useAnswerReveal(text, false, true, sources))
  expect(reopened.render()).toMatchObject({ limit: 5, animate: false, pending: false }); reopened.unmount()
  for (const reduced of [false, true]) {
    vi.mocked(useReducedMotion).mockReturnValue(reduced)
    text = ''; live = true; done = false
    const stopped = harness(() => useAnswerReveal(text, live, done, sources))
    stopped.render(); text = 'Preserved **partial'; live = reduced
    expect(stopped.render()).toMatchObject({ md: text, limit: 2, animate: false, pending: false })
    stopped.unmount(); expect(vi.getTimerCount()).toBe(0)
  }
  vi.mocked(useReducedMotion).mockReturnValue(false)
})

it('starts each run with Thinking and pauses yogurt words while real steps are active', () => {
  vi.useFakeTimers()
  let run = 1, active = true
  const view = harness(() => useThinkingWord(run, active))
  expect(view.render()).toBe('Thinking…')
  vi.advanceTimersByTime(7000)
  const word = view.render(); expect(THINKING_WORDS).toContain(word)
  active = false; view.render(); vi.advanceTimersByTime(21000)
  expect(view.render()).toBe(word); expect(vi.getTimerCount()).toBe(0)
  run++; active = true; view.render()
  expect(view.render()).toBe('Thinking…')
  vi.advanceTimersByTime(6999); expect(view.render()).toBe('Thinking…')
  view.unmount(); expect(vi.getTimerCount()).toBe(0)
})
