import type { WidgetView } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { Pause } from './Icons'
import { LevelBars } from './LevelBars'
import { RecordingTime } from './RecordingTime'
import { Swap } from './Swap'

export function RecordingReturn({ view, go }: { view: WidgetView; go: (route: string) => void }) {
  return <button className="workspace-recording-link no-drag" data-testid="recording-return" data-paused={view.paused}
    aria-label={t('Open {title}', { title: view.title })} aria-description={view.paused ? t('Paused') : t('Recording')}
    title={t('Open {title}', { title: view.title })} onClick={() => go(`/note/${view.meetingId}`)}>
    <Swap className="recording-return-icon" show={view.paused ? 'paused' : 'recording'} options={{
      recording: <LevelBars testId="recording-return-wave" height={16} paused={view.paused} stillBars />,
      paused: <Pause data-testid="recording-return-pause" size={15} fill="currentColor" strokeWidth={0} />,
    }} />
    <RecordingTime view={view} testId="recording-return-time" className="recording-return-time" />
  </button>
}
