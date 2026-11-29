import { execFileSync } from 'node:child_process'
import { userInfo } from 'node:os'

/** where Windows keeps the name its sign-in screen shows (Daniel Brooks), and whose it is (AzureAD\DanielBrooks) */
const LOGON_UI = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI'

/** one value of a `reg query` answer: "    LastLoggedOnDisplayName    REG_SZ    Daniel Brooks" */
const regValue = (out: string, name: string) => new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(.+?)\\s*$`, 'm').exec(out)?.[1] ?? ''

/** Windows's display name for the person signed in, only when the sign-in screen's last person is this one */
function windowsDisplayName(): string {
  const out = execFileSync('reg', ['query', LOGON_UI], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  const who = regValue(out, 'LastLoggedOnSAMUser').split('\\').pop() ?? ''
  return who.toLocaleLowerCase() === userInfo().username.toLocaleLowerCase() ? regValue(out, 'LastLoggedOnDisplayName') : ''
}

let cached: string | undefined
/**
 * The full name of the person using this computer (Daniel Brooks), not the short one (daniel); cached. A Mac's from
 * id -F; Windows's from its sign-in screen (a call app shows that name, not the login name DanielBrooks). Elsewhere, or
 * when there is none, the login name.
 */
export function macFullName(platform: string = process.platform): string {
  if (cached) return cached
  // id -F is the Mac's own: elsewhere it only prints an error
  if (platform === 'darwin') try { cached = execFileSync('id', ['-F'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { cached = '' }
  if (platform === 'win32') try { cached = windowsDisplayName() } catch { cached = '' }
  return (cached ||= userInfo().username)
}
