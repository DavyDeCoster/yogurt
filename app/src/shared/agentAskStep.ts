import { moreItems, t, msg } from './i18n'
import type { AskStep } from './types'

/** a step that runs long says it is still on it this often */
export const STEP_EVERY_MS = 7000

export const THINKING_WORDS = [
  msg('Stirring…'), msg('Swirling…'), msg('Culturing…'), msg('Churning…'),
  msg('Whisking…'), msg('Folding in…'), msg('Blending…'), msg('Straining…'),
  msg('Thickening…'), msg('Setting…'), msg('Chilling…'), msg('Spooning…'),
  msg('Layering…'), msg('Topping…'), msg('Smoothing…'), msg('Fermenting…'),
] as const

/** Each bag uses every word once; its first word cannot repeat the previous bag's last. */
export function thinkingWords(random = Math.random) {
  let bag: string[] = [], last = 'Thinking…'
  return () => {
    if (!bag.length) {
      bag = [...THINKING_WORDS]
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]
      }
      if (bag[0] === last) [bag[0], bag[1]] = [bag[1], bag[0]]
    }
    return last = bag.shift()!
  }
}

/**
 * What an answer that has not started says it is doing: the step main is on, and after each STEP_EVERY_MS (tick)
 * that it is still on it. Thinking rotates without claiming a different task.
 */
export function stepText(step: AskStep | undefined, tick: number): string {
  const words = wordings(step)
  const n = Math.max(0, tick)
  return words[Math.min(n, words.length - 1)]
}

function wordings(step: AskStep | undefined): string[] {
  if (!step || step.kind === 'thinking') return [t('Thinking…')]
  if (step.kind === 'loading') return [t('Loading the model…')]
  if (step.kind === 'searching') return [t('Searching your meetings…'), t('Still searching your meetings…')]
  const next = t('Still reading…')
  const title = step.title?.trim() || t('Untitled meeting')
  // several meetings: named like the scope pill, the closest match first
  if (step.meetings && step.meetings > 1) return [t('Reading {title} {others}…', { title, others: moreItems(step.meetings - 1) }), next]
  return [t('Reading {title}…', { title }), t('Still reading {title}…', { title }), next]
}
