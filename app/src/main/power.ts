import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Whether this computer has a battery, and whether it is running on it now. Only plugged in or not counts, never the
 * battery's level. A computer without a battery is always plugged in, and so is one whose battery can't be read
 * (a Linux without UPower: Electron then says plugged in).
 */
export type Power = {
  /** a battery was found (or the computer was seen on battery): only then does Settings offer the battery choices */
  hasBattery(): boolean
  onBattery(): boolean
  /** the answer to hasBattery once the check is done (Windows and macOS ask the system, which takes a moment) */
  ready: Promise<boolean>
  /** called with true when unplugged, false when plugged in, once per change */
  onChange(fn: (onBattery: boolean) => void): () => void
  dispose(): void
}

/** the part of Electron's powerMonitor used here (all three systems; Linux reads UPower) */
export type PowerMonitor = {
  isOnBatteryPower(): boolean
  on(event: 'on-ac' | 'on-battery', fn: () => void): unknown
  off(event: 'on-ac' | 'on-battery', fn: () => void): unknown
}

type Run = (file: string, args: string[]) => Promise<string>
const run: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 10_000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
})

/** Linux: a power supply of type Battery that powers the computer (scope Device is a mouse's or a headset's) */
export function linuxHasBattery(root = '/sys/class/power_supply', read = (p: string) => readFileSync(p, 'utf8'), list = (p: string) => readdirSync(p)): boolean {
  let names: string[]
  try { names = list(root) } catch { return false }
  return names.some((name) => {
    try {
      if (read(join(root, name, 'type')).trim() !== 'Battery') return false
    } catch { return false }
    try { return read(join(root, name, 'scope')).trim() !== 'Device' } catch { return true }
  })
}

/** Is there a battery in this computer? Any failure to tell says no, so nothing battery-only is offered on a desktop. */
export async function detectBattery(platform: string = process.platform, d: { run?: Run; linux?: () => boolean } = {}): Promise<boolean> {
  const exec = d.run ?? run
  try {
    if (platform === 'linux') return (d.linux ?? linuxHasBattery)()
    // "-InternalBattery-0 (id=…) 87%; charging" on a MacBook; a Mac mini or iMac lists only the power source
    if (platform === 'darwin') return /InternalBattery/i.test(await exec('/usr/bin/pmset', ['-g', 'batt']))
    if (platform === 'win32') {
      const out = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -ClassName Win32_Battery | Measure-Object).Count'])
      return Number.parseInt(out.trim(), 10) > 0
    }
  } catch (e) { console.warn('POWER could not tell whether this computer has a battery', e) }
  return false
}

/** how often the power source is read again, for a system whose change events don't come (Linux) */
export const POWER_POLL_MS = 15_000

export function createPower(d: { monitor: PowerMonitor; detect?: () => Promise<boolean>; pollMs?: number }): Power {
  const listeners = new Set<(onBattery: boolean) => void>()
  const read = () => { try { return d.monitor.isOnBatteryPower() } catch { return false } }
  let battery = read(), found = battery
  const ready = (d.detect ?? (() => detectBattery()))().then((has) => {
    found ||= has
    console.info(`POWER battery=${found ? 'yes' : 'no'} source=${battery ? 'battery' : 'ac'}`)
    return found
  }, () => found)
  const check = () => {
    const now = read()
    if (now === battery) return
    battery = now
    // running on battery proves there is one, whatever the check said
    if (now) found = true
    console.info(`POWER source=${now ? 'battery' : 'ac'}`)
    for (const fn of [...listeners]) { try { fn(now) } catch (e) { console.error('POWER listener failed', e) } }
  }
  d.monitor.on('on-ac', check)
  d.monitor.on('on-battery', check)
  const poll = setInterval(check, d.pollMs ?? POWER_POLL_MS)
  poll.unref?.()
  return {
    hasBattery: () => found,
    onBattery: () => battery,
    ready,
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    dispose() { clearInterval(poll); d.monitor.off('on-ac', check); d.monitor.off('on-battery', check); listeners.clear() },
  }
}

/**
 * Fake mode: the computer's power as a test sets it (YOGURT_FAKE_POWER: none, ac or battery; none by default, like the
 * CI's desktops). The returned set() switches it and says so the way Electron would.
 */
export function fakePowerMonitor(start = process.env.YOGURT_FAKE_POWER): PowerMonitor & { set(source: 'ac' | 'battery'): void; hasBattery: boolean } {
  let battery = start === 'battery'
  const handlers = { 'on-ac': new Set<() => void>(), 'on-battery': new Set<() => void>() }
  return {
    hasBattery: start === 'ac' || start === 'battery',
    isOnBatteryPower: () => battery,
    on: (event, fn) => handlers[event].add(fn),
    off: (event, fn) => handlers[event].delete(fn),
    set(source) {
      battery = source === 'battery'
      for (const fn of [...handlers[battery ? 'on-battery' : 'on-ac']]) fn()
    },
  }
}
