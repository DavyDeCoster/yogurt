import { t, language } from './i18n'

// Future approval steps belong in this discriminated union, linked to a tool call and its exact proposed change.
// Keep awaiting approval, dismissed and applied (with Undo) distinct; a proposed change is never a completed step.
export type AgentMeeting = { meetingId: string; title: string; startedAt: number }
export type AgentCallState = { id: string; name: string; status: 'running' | 'done' | 'error' | 'cancelled'; startedAt: number; durationMs?: number; query?: string; needsApproval: false }
export type AgentStep = ({ kind: 'found'; count: number } | { kind: 'summary' | 'transcript'; title: string } | { kind: 'words' | 'meaning'; query: string; count: number } | { kind: 'limit' | 'failed' | 'shortened' }) & { period?: { from: number; to: number }; runDurationMs?: number; call?: AgentCallState; meetings?: AgentMeeting[] }
export function agentStepText(step: AgentStep): string {
  if (step.call?.status === 'cancelled') return t('Stopped')
  if (step.call?.status === 'error') return t('That search could not finish.')
  if (step.call?.status === 'running') return step.kind === 'summary' || step.kind === 'transcript'
    ? t('Reading {title}…', { title: step.title || t('Untitled meeting') }) : t('Searching your meetings…')
  switch (step.kind) {
    case 'found': return t('Found {count} meetings.', { count: step.count }) + (step.period ? ' ' + new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric', year: 'numeric' }).formatRange(new Date(step.period.from), new Date(step.period.to - 1)) : '')
    case 'summary': return t('Read the summary of {title}.', { title: step.title })
    case 'transcript': return t('Read part of the transcript of {title}.', { title: step.title })
    case 'words': return t('Searched for “{query}” and found {count} meetings.', { query: step.query, count: step.count })
    case 'meaning': return t('Searched by meaning and found {count} meetings.', { count: step.count })
    case 'shortened': return t('Summaries were shortened to fit.')
    case 'limit': return t('Answering from what was found.')
    case 'failed': return t('That search could not finish.')
  }
}

/** A call keeps its place as its result arrives; older saved steps have no call identity. */
export function recordAgentStep(steps: AgentStep[], step: AgentStep): AgentStep[] {
  const index = step.call ? steps.findIndex(s => s.call?.id === step.call!.id) : -1
  return index < 0 ? [...steps, step] : steps.map((s, i) => i === index ? step : s)
}
