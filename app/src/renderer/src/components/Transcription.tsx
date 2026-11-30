import { AudioLines, Loader } from './Icons'
import { InlineError } from './InlineError'
import { t } from '../../../shared/i18n'
import { transcriptionLabel, type TranscriptionState } from '../../../shared/transcription'
import { Swap, SwapText } from './Swap'

export function TranscriptionControl({state,onStop}:{state:TranscriptionState;onStop:()=>void}) {
  const title=state==='preparing'?t('Cancel'):t('Stop transcription')
  return <button className="workspace-button note-resume-action" data-processing="true" aria-busy="true" data-testid="transcription-stop" aria-label={title} title={title} onClick={onStop}>
    <Swap show="busy" options={{busy:<span className="summary-stop-icon"><Loader className="flex-none" size={14}/><span className="summary-stop-square"/></span>}}/>
    <SwapText text={state==='preparing'?t('Preparing audio…'):state==='waiting-power'?t('Waiting for the charger'):t('Transcribing…')}/>
  </button>
}

export type TranscriptNotice =
  | { kind: 'after-call' }
  /** During the call when plugged in, on battery: started on battery (no lines yet) or unplugged partway */
  | { kind: 'battery-call' }
  | { kind: 'manual-call' }
  | { kind: 'waiting'; state: 'waiting-model' | 'waiting-recording' }
  | { kind: 'transcribe'; state?: 'manual' | 'stopped' | 'error' | 'waiting-power'; run: () => void; disabled: boolean }
  | { kind: 'upload'; run: () => void }

export function transcriptionNotice(state: TranscriptionState | null | undefined, run: () => void, disabled: boolean): TranscriptNotice | undefined {
  if (state === 'waiting-model' || state === 'waiting-recording') return { kind: 'waiting', state }
  // waiting for the charger: the person can still transcribe now, on battery
  if (!state || state === 'manual' || state === 'stopped' || state === 'error' || state === 'waiting-power') return { kind: 'transcribe', state: state ?? undefined, run, disabled }
}

/** why this call is transcribed after it: unplugged partway (lines so far) or on battery from the start */
export const batteryCallText = (hasLines: boolean) => hasLines
  ? t('Live transcription stopped because your computer is on battery. Yogurt will finish the transcript after the call.')
  : t('Your computer is on battery, so Yogurt will transcribe this call after you stop recording.')

export function TranscriptionNotice({ notice, centered, hasLines }: { notice: TranscriptNotice; centered: boolean; hasLines: boolean }) {
  if (notice.kind === 'manual-call' || notice.kind === 'after-call' || notice.kind === 'battery-call' || notice.kind === 'waiting') return <p role="status" data-testid={notice.kind === 'battery-call' ? 'transcription-battery' : undefined} className={centered ? undefined : 'transcription-notice text-xs text-muted'}>{notice.kind === 'manual-call' ? t('You can transcribe this call when you are ready.') : notice.kind === 'after-call' ? t('Yogurt will transcribe this call after you stop recording.') : notice.kind === 'battery-call' ? batteryCallText(hasLines) : transcriptionLabel(notice.state)}</p>

  const upload = notice.kind === 'upload'
  const message = upload ? t("Yogurt couldn't read this audio file.") : notice.state === 'manual' ? t('You can transcribe this call when you are ready.') : transcriptionLabel(notice.state)
  const label = upload ? t('Upload a file') : notice.state === 'waiting-power' ? t('Transcribe now') : hasLines ? t('Continue transcription') : t('Transcribe')
  const button = <button type="button" data-testid={upload ? undefined : 'transcription-continue'} disabled={!upload && notice.disabled} onClick={notice.run}
    className={centered || upload ? `workspace-button${!upload && notice.state === 'manual' ? ' primary' : ''}` : 'summary-generate flex items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm whitespace-nowrap text-ink hover:bg-[var(--line)] focus-visible:bg-[var(--line)] disabled:opacity-50'}>
    {!centered && !upload && <AudioLines size={15} className="text-muted" aria-hidden="true" />}{label}
  </button>

  if (upload && !centered) return <InlineError testId="upload-preparation-failed"><span>{message}</span>{button}</InlineError>
  return <div data-testid={upload ? 'upload-preparation-failed' : 'transcription-notice'} data-state={upload ? 'failed' : notice.state} role={upload ? 'alert' : undefined}
    className={centered ? 'transcript-empty-notice' : 'summary-stopped transcription-notice'}>
    {message && <p role={upload ? undefined : 'status'}>{message}</p>}
    {button}
  </div>
}
