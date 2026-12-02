import { msg } from './i18n'

/**
 * Things still being worked on, which a person can try from Settings → Beta. Each is one switch, off unless turned
 * on, kept in settings.json under its key. A new one is a line here (and the code that asks betaOn for its key).
 */
export const BETA_FEATURES = [
  {
    key: 'tellSpeakersApart',
    title: msg('Tell speakers apart'),
    description: msg('After a meeting, Yogurt tells people apart by their voices and labels them Speaker 1, Speaker 2 and so on. It all happens on this computer. Turning this on downloads a small model, about 100 MB.'),
  },
  {
    key: 'askAgent',
    title: msg('Improved Ask'),
    description: msg("We're building a better Ask that uses tool calls to search your meetings and shows each step as it answers, all on this computer. It's still in beta and coming to everyone soon. Turn it on for early access."),
  },
] as const

export type BetaKey = typeof BETA_FEATURES[number]['key']
export type VoiceModelState = { phase: 'off' | 'waiting' | 'ready' | 'failed' } | { phase: 'downloading'; fraction: number }
export const isBetaKey = (key: unknown): key is BetaKey => BETA_FEATURES.some((f) => f.key === key)

/** A beta feature is on only when the person turned it on: never by default, also for settings saved before it existed */
export const betaOn = (settings: Partial<Record<BetaKey, unknown>>, key: BetaKey): boolean => settings[key] === true
