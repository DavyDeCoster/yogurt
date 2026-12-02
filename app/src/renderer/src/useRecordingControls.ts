import { useRef, useState } from 'react'
import { changeMeetingPause } from './meetingRowMotion'

/** List menus and the note header control the same active session; finished-note resume is separate. */
export function useRecordingControls(id: string, recording: boolean, paused: boolean) {
  const pending = useRef(false)
  const [pausing, setPausing] = useState(false)
  const [pauseFailed, setPauseFailed] = useState<'pause' | 'resume' | null>(null)
  const togglePause = async () => {
    if (!recording || pending.current) return
    pending.current = true
    setPausing(true); setPauseFailed(null)
    try {
      if (!await changeMeetingPause(id, !paused, () => window.yogurt.meetings.setPaused(id, !paused))) setPauseFailed(paused ? 'resume' : 'pause')
      else return await window.yogurt.meetings.get(id)
    } catch { setPauseFailed(paused ? 'resume' : 'pause') }
    finally { pending.current = false; setPausing(false) }
  }
  const stop = () => {
    if (!recording) return false
    window.yogurt.meetings.stop(id)
    return true
  }
  return { pausing, pauseFailed, togglePause, stop }
}
