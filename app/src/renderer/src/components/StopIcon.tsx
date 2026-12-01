import { Loader } from './Icons'
import { Swap } from './Swap'

export function StopIcon() {
  return <Swap show="busy" options={{ busy: <span className="summary-stop-icon"><Loader className="flex-none" size={14} /><span className="summary-stop-square" /></span> }} />
}
