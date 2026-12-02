import { Pause, Play, Square } from './Icons'
import { t } from '../../../shared/i18n'

export type RecordingMenuActions = { paused: boolean; busy: boolean; pause: () => void; stop: (pointer: boolean) => void }

export function RecordingMenuItems({ actions, close, className }: { actions?: RecordingMenuActions; close: () => void; className?: string }) {
  if (!actions) return null
  const Icon = actions.paused ? Play : Pause
  return <>
    <button role="menuitem" data-testid="meeting-recording-pause" className={className} disabled={actions.busy} onClick={() => { actions.pause(); close() }}>
      <Icon size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" />{actions.paused ? t('Resume') : t('Pause')}
    </button>
    <button role="menuitem" data-testid="meeting-recording-stop" className={className} onClick={event => { close(); actions.stop(event.detail > 0) }}>
      <Square size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />{t('Stop')}
    </button>
    <div role="separator" className="meeting-menu-divider" />
  </>
}
