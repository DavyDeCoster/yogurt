import { describe, expect, it } from 'vitest'
import { stepText, STEP_EVERY_MS, thinkingWords, THINKING_WORDS } from '../src/shared/agentAskStep'

describe('stepText: what an answer that has not started says it is doing', () => {
  it('waiting in line, or with no step yet, it is getting ready', () => {
    expect(stepText(undefined, 0)).toBe('Thinking…')
  })
  it('names the step that runs: loading, searching, reading one meeting or several', () => {
    expect(stepText({ kind: 'loading' }, 0)).toBe('Loading the model…')
    expect(stepText({ kind: 'searching' }, 0)).toBe('Searching your meetings…')
    expect(stepText({ kind: 'reading', title: 'Standup' }, 0)).toBe('Reading Standup…')
    expect(stepText({ kind: 'reading', meetings: 3, title: 'Standup' }, 0)).toBe('Reading Standup and 2 more…')
    expect(stepText({ kind: 'reading', meetings: 2, title: 'Standup' }, 0)).toBe('Reading Standup and 1 more…')
    expect(stepText({ kind: 'reading', meetings: 1, title: 'Standup' }, 0)).toBe('Reading Standup…')
    expect(stepText({ kind: 'reading', title: '  ' }, 0)).toBe('Reading Untitled meeting…')
  })
  it('a long step says it is still on it, then stays on the last wording', () => {
    const read = { kind: 'reading' as const, title: 'Standup' }
    expect(stepText(read, 1)).toBe('Still reading Standup…')
    expect(stepText(read, 2)).toBe('Still reading…')
    expect(stepText(read, 9)).toBe('Still reading…')
    expect(stepText({ kind: 'loading' }, 5)).toBe('Loading the model…')
    expect(stepText({ kind: 'searching' }, 5)).toBe('Still searching your meetings…')
    expect(stepText({ kind: 'reading', meetings: 4, title: 'Standup' }, 1)).toBe('Still reading…')
    expect(STEP_EVERY_MS).toBe(7000)
  })
  it('never says notes are being generated: that is the summary\'s wording, not an answer\'s', () => {
    const steps = [undefined, { kind: 'loading' as const }, { kind: 'searching' as const }, { kind: 'reading' as const, title: 'Standup' }, { kind: 'reading' as const, meetings: 2, title: 'Standup' }]
    for (const step of steps) for (const n of [0, 1, 2, 9]) expect(stepText(step, n)).not.toMatch(/generating/i)
  })
})


it('shuffles every yogurt word once, without repeats at a bag boundary', () => {
  expect(THINKING_WORDS).toHaveLength(16)
  const next = thinkingWords(() => .3)
  const words = Array.from({ length: 48 }, () => next())
  for (let i = 0; i < words.length; i += 16) expect(new Set(words.slice(i, i + 16))).toEqual(new Set(THINKING_WORDS))
  for (let i = 1; i < words.length; i++) expect(words[i]).not.toBe(words[i - 1])
  expect(stepText(undefined, 100)).toBe('Thinking…')
})
