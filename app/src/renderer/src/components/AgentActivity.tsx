import { ThinkingDots } from './ThinkingDots'
import { useThinkingWord } from '../useThinkingWord'
import { useEffect, useState } from 'react'
import { stepText, STEP_EVERY_MS } from '../../../shared/agentAskStep'
import { agentStepText, type AgentMeeting, type AgentStep } from '../../../shared/askAgent'
import type { ConversationTurn, LibrarySource } from '../../../shared/types'
import { language, t } from '../../../shared/i18n'
import { Check, ChevronRight, FileText, Search, Square, X } from './Icons'

type OpenSource = (source: LibrarySource) => void
const duration = (ms: number) => new Intl.NumberFormat(language(), { style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1 }).format(ms / 1000)

function Meetings({ meetings, onSource }: { meetings?: AgentMeeting[]; onSource: OpenSource }) {
  return <div className="agent-meetings">{meetings?.map(meeting => <button key={meeting.meetingId} type="button" className="agent-meeting" title={meeting.title || t('Untitled meeting')} onClick={() => onSource({ ...meeting, n: 0, atMs: null })}>
    <FileText size={13} /><span>{meeting.title || t('Untitled meeting')}</span>
    <time dateTime={new Date(meeting.startedAt).toISOString()}>{new Intl.DateTimeFormat(language(), { year: 'numeric', month: 'short', day: 'numeric' }).format(meeting.startedAt)}</time>
  </button>)}</div>
}
function SearchResult({ step, onSource }: { step: AgentStep; onSource: OpenSource }) {
  return <>{step.call?.query && <p className="agent-query" dir="auto">{step.call.query}</p>}<Meetings meetings={step.meetings} onSource={onSource} /></>
}
function ReadResult({ step, onSource }: { step: AgentStep; onSource: OpenSource }) {
  return <><p>{step.kind === 'transcript' ? t('Transcript') : t('Summary')}</p><Meetings meetings={step.meetings} onSource={onSource} /></>
}
const renderers = { find_meetings: SearchResult, search_words: SearchResult, search_meaning: SearchResult, get_summary: ReadResult, get_transcript: ReadResult }

export function AgentToolCall({ step, onSource, live }: { step: AgentStep; onSource: OpenSource; live: boolean }) {
  const active = live && step.call?.status === 'running'
  const status = step.call?.status ?? (step.kind === 'failed' ? 'error' : 'done')
  const Icon = status === 'error' ? X : status === 'cancelled' ? Square : active ? (step.kind === 'summary' || step.kind === 'transcript' ? FileText : Search) : Check
  const label = status === 'done' && (step.kind === 'words' || step.kind === 'meaning') ? t('Found {count} meetings.', { count: step.count }) : agentStepText(step)
  const Result = renderers[step.call?.name as keyof typeof renderers] ?? (step.kind === 'summary' || step.kind === 'transcript' ? ReadResult : SearchResult)
  return <details className="agent-call" data-state={status}>
    <summary><ChevronRight size={12} className="agent-chevron" /><Icon size={13} /><span className={active ? 'chat-step' : undefined}>{label}</span>
      {step.call?.query && <span className="agent-query-chip" title={step.call.query} dir="auto">{step.call.query}</span>}
    </summary>
    <div className="agent-call-result"><Result step={step} onSource={onSource} /></div>
  </details>
}

/** One native disclosure per answer keeps explicit expansion and keyboard focus through streaming updates. */
export function AgentActivity({ turn, onSource, answerVisible = !!turn.answer }: { turn: ConversationTurn; onSource: OpenSource; answerVisible?: boolean }) {
  const steps = turn.steps ?? []
  const running = turn.status === 'answering'
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running, turn.id, turn.startedAt])
  const elapsed = running ? Math.max(0, clock - (turn.startedAt ?? clock)) : steps[0]?.runDurationMs
  const current = steps.at(-1)
  const active = running && current?.call?.status === 'running'
  const thinking = useThinkingWord(`${turn.id}/${turn.startedAt ?? ''}`, running && !turn.answer && !active && (!!steps.length || !turn.step || turn.step.kind === 'thinking'))
  const tick = Math.floor((elapsed ?? 0) / STEP_EVERY_MS)
  const label = turn.status === 'failed' ? t("Yogurt couldn't answer that.") : turn.status === 'stopped' ? t('Stopped')
    : !running ? t('Meeting activity') : turn.answer ? t('Writing the answer…')
      : active ? agentStepText(current!) : steps.length || !turn.step || turn.step.kind === 'thinking' ? thinking : stepText(turn.step, tick)
  const dots = running && !answerVisible && <ThinkingDots />
  const time = elapsed !== undefined && <span className="agent-duration" aria-hidden={running || undefined}>{duration(running ? Math.floor(elapsed / 1000) * 1000 : elapsed)}</span>
  if (!steps.length) return running ? <p className="chat-progress">{dots}<span className="chat-step" role="status">{label}</span>{time}</p> : null
  return <div className="agent-activity">
    <span className="sr-only" role="status">{label}{!running && elapsed !== undefined ? ` · ${duration(elapsed)}` : ''}</span>
    <details className="agent-timeline">
      <summary><ChevronRight size={12} className="agent-chevron" />{dots}<span className={running ? 'chat-step' : undefined}>{label}</span>{time}</summary>
      <ol>{steps.map((step, i) => <li key={step.call ? `call-${step.call.id}` : `step-${i}`}><AgentToolCall step={step} onSource={onSource} live={!!active && step === current} /></li>)}</ol>
    </details>
  </div>
}
