import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hookPreferences } from '../src/main/preferences'
import { loadSettings, updateSettings } from '../src/main/settings'

const handlers = vi.hoisted(() => new Map<string, Function>())
vi.mock('electron', () => ({ app: { getPreferredSystemLanguages: () => ['en-US'] },
  ipcMain: { handle: (channel: string, fn: Function) => handlers.set(channel, fn) }, BrowserWindow: {}, nativeTheme: {} }))
let dir: string
afterEach(() => { rmSync(dir, { recursive: true, force: true }); handlers.clear() })

it('defaults to detection on, persists off across launches and only signals successful changes', () => {
  dir = mkdtempSync(join(tmpdir(), 'yogurt-prefs-'))
  const file = join(dir, 'settings.json')
  const deps = { file, permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false,
    setLogin: vi.fn(), setTrayVisible: vi.fn(), setShowNextMeeting: vi.fn(), setDockVisible: vi.fn(),
    loginOn: () => false, macName: () => '', relaunch: () => false }
  const changed = vi.fn()
  const { read } = hookPreferences({ ...deps, detectionChanged: changed })
  const set = (on: unknown) => handlers.get('settings:detect-meetings')!({}, on)
  expect(read().detectMeetingsAutomatically).toBe(true)
  set('false')
  set(true)
  expect(changed).not.toHaveBeenCalled()
  set(false)
  expect(changed).toHaveBeenCalledWith(false)
  expect(loadSettings(file)).toEqual({ detectMeetingsAutomatically: false })
  const reopened = hookPreferences({ ...deps, detectionChanged: changed })
  expect(reopened.read().detectMeetingsAutomatically).toBe(false)
  set(true)
  expect(changed.mock.calls).toEqual([[false], [true]])
  expect(loadSettings(file)).toEqual({})
})

it('migrates the boolean, validates timing values and keeps the old settings API working', () => {
  dir = mkdtempSync(join(tmpdir(), 'yogurt-prefs-'))
  const file = join(dir, 'settings.json')
  const deps = { file, permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false,
    setLogin: vi.fn(), setTrayVisible: vi.fn(), setShowNextMeeting: vi.fn(), setDockVisible: vi.fn(),
    loginOn: () => false, macName: () => '', relaunch: () => false }
  const prefs = hookPreferences(deps)
  expect(prefs.read()).toMatchObject({ liveTranscript: true, transcriptionTiming: 'live', summaryTiming: 'after-call' })
  updateSettings(file, { liveTranscript: false })
  expect(prefs.read()).toMatchObject({ liveTranscript: false, transcriptionTiming: 'after-call' })
  for (const value of [null, true, 'later', {}]) {
    expect(prefs.setTranscriptionTiming(value)).toBe(false)
    expect(prefs.setSummaryTiming(value)).toBe(false)
  }
  prefs.setTranscriptionTiming('manual');prefs.setSummaryTiming('manual')
  expect(hookPreferences(deps).read()).toMatchObject({ liveTranscript: false, transcriptionTiming: 'manual', summaryTiming: 'manual' })
  expect(loadSettings(file).liveTranscript).toBe(false)
  handlers.get('settings:live-transcript')!({}, true)
  expect(prefs.read()).toMatchObject({ liveTranscript: true, transcriptionTiming: 'live', summaryTiming: 'manual' })
  handlers.get('settings:live-transcript')!({}, false)
  expect(prefs.read().transcriptionTiming).toBe('after-call')
})

it('offers During the call when plugged in and Wait for the charger, says whether there is a battery, and refuses junk', async () => {
  dir = mkdtempSync(join(tmpdir(), 'yogurt-prefs-'))
  const file = join(dir, 'settings.json')
  let has = false, release!: () => void
  const ready = new Promise<void>(r => { release = r })
  const changed = vi.fn()
  const deps = { file, permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false,
    setLogin: vi.fn(), setTrayVisible: vi.fn(), setShowNextMeeting: vi.fn(), setDockVisible: vi.fn(),
    loginOn: () => false, macName: () => '', relaunch: () => false, battery: { has: () => has, ready }, waitForChargerChanged: changed }
  const prefs = hookPreferences(deps)
  expect(prefs.read()).toMatchObject({ hasBattery: false, waitForCharger: false })
  // Settings waits for the battery check rather than show the rows a moment late
  const got = handlers.get('settings:get')!({}) as Promise<{ hasBattery: boolean }>
  has = true; release()
  expect((await got).hasBattery).toBe(true)
  expect(prefs.setTranscriptionTiming('live-on-power')).toBe(true)
  expect(loadSettings(file)).toMatchObject({ transcriptionTiming: 'live-on-power' })
  // older Yogurts reading the file see it as live
  expect(loadSettings(file).liveTranscript).toBeUndefined()
  expect(prefs.read()).toMatchObject({ transcriptionTiming: 'live-on-power', liveTranscript: false })
  for (const value of [null, 'yes', 1, {}]) expect(prefs.setWaitForCharger(value)).toBe(false)
  expect(changed).not.toHaveBeenCalled()
  handlers.get('settings:wait-for-charger')!({}, true)
  expect(prefs.read().waitForCharger).toBe(true)
  expect(changed).toHaveBeenCalledWith(true)
  expect(hookPreferences(deps).read().waitForCharger).toBe(true)
  handlers.get('settings:wait-for-charger')!({}, false)
  expect(loadSettings(file)).not.toHaveProperty('waitForCharger')
  expect(prefs.setTranscriptionTiming('live-on-battery')).toBe(false)
  expect(prefs.read().transcriptionTiming).toBe('live-on-power')
})

it('Settings never waits long for a battery check that hangs', async () => {
  vi.useFakeTimers()
  try {
    dir = mkdtempSync(join(tmpdir(), 'yogurt-prefs-'))
    hookPreferences({ file: join(dir, 'settings.json'), permissions: {} as Parameters<typeof hookPreferences>[0]['permissions'], ask: false,
      setLogin: vi.fn(), setTrayVisible: vi.fn(), setShowNextMeeting: vi.fn(), setDockVisible: vi.fn(),
      loginOn: () => false, macName: () => '', relaunch: () => false, battery: { has: () => false, ready: new Promise(() => {}) } })
    const got = handlers.get('settings:get')!({}) as Promise<{ hasBattery: boolean }>
    await vi.advanceTimersByTimeAsync(3000)
    expect((await got).hasBattery).toBe(false)
  } finally { vi.useRealTimers() }
})
