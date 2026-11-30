import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPower, detectBattery, fakePowerMonitor, linuxHasBattery, type PowerMonitor } from '../src/main/power'
import { openStore, type Store } from '../src/main/store'
import { activeMeeting, deferActiveTranscription, initMeetings, onMeetingStart, startMeeting, stopMeeting } from '../src/main/meeting'
import { createSavedTranscriptions } from '../src/main/savedTranscription'
import { WidgetModel } from '../src/main/widgetModel'
import { transcriptionTimingSetting, waitsForCharger, type Settings } from '../src/main/settings'
import { transcriptionBusy, transcriptionLabel } from '../src/shared/transcription'
import { hookBatteryTranscription } from '../src/main/batteryTranscription'

const cleanup: Array<() => void> = []
afterEach(() => { cleanup.splice(0).reverse().forEach((fn) => fn()); vi.useRealTimers() })

describe('finding a battery', () => {
  const sysfs = (supplies: Record<string, { type: string; scope?: string }>) => ({
    list: () => Object.keys(supplies),
    read: (p: string) => {
      const [, name, file] = p.replace(/\\/g, '/').match(/power_supply\/([^/]+)\/(\w+)$/)!
      const v = supplies[name]?.[file as 'type' | 'scope']
      if (v === undefined) throw new Error('ENOENT')
      return `${v}\n`
    },
  })
  it('Linux: a laptop battery counts; mains, USB and a mouse or headset battery do not', () => {
    const laptop = sysfs({ AC: { type: 'Mains' }, BAT0: { type: 'Battery' } })
    expect(linuxHasBattery('/sys/class/power_supply', laptop.read, laptop.list)).toBe(true)
    const desktop = sysfs({ AC: { type: 'Mains' }, 'ucsi-source-psy-USBC000:001': { type: 'USB' }, hidpp_battery_0: { type: 'Battery', scope: 'Device' } })
    expect(linuxHasBattery('/sys/class/power_supply', desktop.read, desktop.list)).toBe(false)
    expect(linuxHasBattery('/nope', desktop.read, () => { throw new Error('ENOENT') })).toBe(false)
  })
  it('macOS reads pmset and Windows asks for Win32_Battery; any failure says no battery', async () => {
    const mac = vi.fn(async () => "Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true\n")
    expect(await detectBattery('darwin', { run: mac })).toBe(true)
    expect(mac).toHaveBeenCalledWith('/usr/bin/pmset', ['-g', 'batt'])
    expect(await detectBattery('darwin', { run: async () => "Now drawing from 'AC Power'\n" })).toBe(false)
    expect(await detectBattery('win32', { run: async () => '1\r\n' })).toBe(true)
    expect(await detectBattery('win32', { run: async () => '0\r\n' })).toBe(false)
    expect(await detectBattery('win32', { run: async () => '' })).toBe(false)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); cleanup.push(() => warn.mockRestore())
    expect(await detectBattery('win32', { run: async () => { throw new Error('powershell missing') } })).toBe(false)
    expect(await detectBattery('freebsd')).toBe(false)
    expect(await detectBattery('linux', { linux: () => true })).toBe(true)
  })
})

describe('watching the power source', () => {
  const quiet = () => { const info = vi.spyOn(console, 'info').mockImplementation(() => {}); cleanup.push(() => info.mockRestore()) }
  it('says each change once, from events or the poll, and running on battery proves a battery', async () => {
    quiet(); vi.useFakeTimers()
    const monitor = fakePowerMonitor('none')
    const power = createPower({ monitor, detect: async () => false, pollMs: 1000 }); cleanup.push(() => power.dispose())
    expect(await power.ready).toBe(false)
    expect(power.hasBattery()).toBe(false)
    const seen: boolean[] = []
    power.onChange((b) => seen.push(b))
    monitor.set('battery'); monitor.set('battery')
    expect(seen).toEqual([true])
    expect(power.onBattery()).toBe(true)
    expect(power.hasBattery()).toBe(true)
    monitor.set('ac')
    expect(seen).toEqual([true, false])
    expect(power.hasBattery()).toBe(true)
  })
  it('Linux, where no change event comes: the poll notices the unplug', async () => {
    quiet(); vi.useFakeTimers()
    let battery = false
    const silent: PowerMonitor = { isOnBatteryPower: () => battery, on: () => {}, off: () => {} }
    const power = createPower({ monitor: silent, detect: async () => true, pollMs: 1000 }); cleanup.push(() => power.dispose())
    const seen: boolean[] = []
    power.onChange((b) => seen.push(b))
    battery = true
    await vi.advanceTimersByTimeAsync(999)
    expect(seen).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(seen).toEqual([true])
  })
  it('a listener that throws never stops the others, and dispose stops listening', () => {
    quiet()
    const err = vi.spyOn(console, 'error').mockImplementation(() => {}); cleanup.push(() => err.mockRestore())
    const monitor = fakePowerMonitor('ac')
    const power = createPower({ monitor, detect: async () => true })
    const seen: boolean[] = []
    power.onChange(() => { throw new Error('boom') })
    power.onChange((b) => seen.push(b))
    monitor.set('battery')
    expect(seen).toEqual([true])
    power.dispose()
    monitor.set('ac')
    expect(seen).toEqual([true])
  })
  it('a battery that can not be read (Electron throws) is plugged in', () => {
    quiet()
    const power = createPower({ monitor: { isOnBatteryPower: () => { throw new Error('no UPower') }, on: () => {}, off: () => {} }, detect: async () => false })
    cleanup.push(() => power.dispose())
    expect(power.onBattery()).toBe(false)
  })
})

describe('the settings', () => {
  it('keeps During the call when plugged in, and only waits for the charger when asked and not Manually', () => {
    expect(transcriptionTimingSetting({ transcriptionTiming: 'live-on-power' })).toBe('live-on-power')
    expect(transcriptionTimingSetting({ transcriptionTiming: 'nonsense' as never })).toBe('live')
    expect(waitsForCharger({})).toBe(false)
    expect(waitsForCharger({ waitForCharger: true })).toBe(true)
    expect(waitsForCharger({ waitForCharger: true, transcriptionTiming: 'after-call' })).toBe(true)
    expect(waitsForCharger({ waitForCharger: true, transcriptionTiming: 'manual' })).toBe(false)
  })
  it('Waiting for the charger is a waiting state like the others', () => {
    expect(transcriptionBusy('waiting-power')).toBe(true)
    expect(transcriptionLabel('waiting-power')).toBe('Waiting for the charger')
  })
})

describe('a call with During the call when plugged in', () => {
  let store: Store, settings: Settings, battery: boolean
  const begin = () => {
    store = openStore(':memory:'); cleanup.push(() => { if (activeMeeting()) stopMeeting(activeMeeting()!.id); store.close() })
    settings = { transcriptionTiming: 'live-on-power' }; battery = false
    initMeetings(store, () => settings, () => battery)
  }
  it('plugged in: transcribed live, like During the call', () => {
    begin()
    const m = startMeeting({ title: 'Plugged in', app: null, event: null })
    expect(m.transcriptionDeferred).toBeFalsy(); expect(m.powerDeferred).toBeFalsy()
    expect(store.meeting(m.id)?.transcriptionPending).toBeFalsy()
  })
  it('on battery at the start: transcribed after the call, and the note knows why', () => {
    begin(); battery = true
    const m = startMeeting({ title: 'On battery', app: null, event: null })
    expect(store.meeting(m.id)).toMatchObject({ transcriptionDeferred: true, transcriptionPending: true, powerDeferred: true })
    expect(store.meeting(m.id)?.transcriptionState).toBeUndefined()
    stopMeeting(m.id)
    expect(store.meeting(m.id)?.transcriptionState).toBe('queued')
  })
  it('During the call on battery stays live: only the new choice looks at the battery', () => {
    begin(); battery = true; settings = { transcriptionTiming: 'live' }
    const m = startMeeting({ title: 'Live anyway', app: null, event: null })
    expect(m.transcriptionDeferred).toBeFalsy(); expect(m.powerDeferred).toBeFalsy()
    expect(deferActiveTranscription(m.id)).toBeDefined() // the caller decides; index.ts only calls it for live-on-power
  })
  it('unplugged partway: the rest is transcribed after the call, and plugging back in does not bring live back', () => {
    begin()
    const m = startMeeting({ title: 'Unplugged', app: null, event: null })
    battery = true
    const deferred = deferActiveTranscription(m.id)
    expect(deferred).toMatchObject({ transcriptionDeferred: true, transcriptionPending: true, powerDeferred: true })
    expect(activeMeeting()).toMatchObject({ transcriptionDeferred: true })
    battery = false
    expect(deferActiveTranscription(m.id)).toBeUndefined()
    expect(activeMeeting()).toMatchObject({ transcriptionDeferred: true })
    stopMeeting(m.id)
    expect(store.meeting(m.id)).toMatchObject({ state: 'stopped', transcriptionState: 'queued', powerDeferred: true })
  })
  it('never defers a meeting that is not the one recording, is already after the call, or has stopped', () => {
    begin()
    const other = store.createMeeting({ title: 'Old', startedAt: 1, endedAt: 2, state: 'stopped', attendees: [], eventId: null, app: null })
    expect(deferActiveTranscription(other.id)).toBeUndefined()
    expect(store.meeting(other.id)?.transcriptionDeferred).toBeFalsy()
    battery = true
    const m = startMeeting({ title: 'Started on battery', app: null, event: null })
    expect(deferActiveTranscription(m.id)).toBeUndefined()
    stopMeeting(m.id)
    expect(deferActiveTranscription(m.id)).toBeUndefined()
    expect(deferActiveTranscription('no-such-id')).toBeUndefined()
  })
  it('keeps why across a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yogurt-battery-')); cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'notes.db')
    let s = openStore(file)
    initMeetings(s, () => ({ transcriptionTiming: 'live-on-power' }), () => true)
    const m = startMeeting({ title: 'Restart', app: null, event: null }); stopMeeting(m.id)
    s.close(); s = openStore(file); cleanup.push(() => s.close())
    expect(s.meeting(m.id)).toMatchObject({ powerDeferred: true, transcriptionDeferred: true, transcriptionState: 'queued' })
  })
})

describe('the after-call queue with Wait for the charger', () => {
  let store: Store, onBattery: boolean, waits: boolean
  const transcribe = vi.fn(), summarize = vi.fn()
  const note = () => store.createMeeting({ title: 'Planning', startedAt: 100, endedAt: 200, state: 'stopped', attendees: [], eventId: null, app: null, transcriptionPending: true, transcriptionDeferred: true })
  const line = (id: string, start = 0, end = 100, text = 'A line') => ({ meetingId: id, track: 'them' as const, startMs: start, endMs: end, text, speaker: null })
  const make = () => {
    const jobs = createSavedTranscriptions({ store, ready: () => true, recording: () => false, tracks: async () => ({ them: (async function* () { yield new Float32Array(1600) })() }),
      transcribe, summarize, changed: () => {}, waitForPower: () => onBattery && waits })
    cleanup.push(() => jobs.shutdown())
    return jobs
  }
  const setup = () => {
    store = openStore(':memory:'); cleanup.push(() => store.close())
    onBattery = true; waits = true
    transcribe.mockReset(); summarize.mockReset(); transcribe.mockResolvedValue(true)
  }
  it('on battery, what Yogurt starts by itself waits; plugging in runs it and writes the summary', async () => {
    setup()
    const jobs = make(), id = note().id
    store.updateMeeting(id, { transcriptionState: 'queued' })
    await jobs.pump()
    expect(store.meeting(id)?.transcriptionState).toBe('waiting-power')
    expect(transcribe).not.toHaveBeenCalled()
    await jobs.pump()
    expect(transcribe).not.toHaveBeenCalled()
    onBattery = false; jobs.powerChanged()
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(summarize).toHaveBeenCalledWith(id)
  })
  it('switched off, or plugged in, nothing waits', async () => {
    setup(); waits = false
    const jobs = make(), id = note().id
    store.updateMeeting(id, { transcriptionState: 'queued' })
    await jobs.pump()
    expect(store.meeting(id)?.transcriptionState).toBe('done')
  })
  it('what the person starts runs right away on battery, and a re-read Yogurt starts by itself waits', async () => {
    setup()
    const jobs = make(), id = note().id
    expect(await jobs.start(id, false, true)).toBe(true)
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
    store.addSegments([line(id)])
    expect(await jobs.start(id, true)).toBe(true)
    await jobs.pump()
    expect(store.meeting(id)?.transcriptionState).toBe('waiting-power')
    expect(transcribe).toHaveBeenCalledTimes(1)
  })
  it('Transcribe now on a waiting meeting runs it on battery; on anything else it does nothing', async () => {
    setup()
    const jobs = make(), id = note().id
    // finished already: nothing waits on it
    const other = store.createMeeting({ title: 'Done', startedAt: 100, endedAt: 200, state: 'stopped', attendees: [], eventId: null, app: null }).id
    store.updateMeeting(id, { transcriptionState: 'queued' })
    await jobs.pump()
    expect(store.meeting(id)?.transcriptionState).toBe('waiting-power')
    expect(jobs.now(other)).toBe(false)
    expect(jobs.now('missing')).toBe(false)
    expect(jobs.now(id)).toBe(true)
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
  })
  it('unplugged mid-transcription: automatic work stops where it is, then goes on from there once plugged in', async () => {
    setup(); onBattery = false
    const jobs = make(), id = note().id
    transcribe.mockImplementationOnce(async (_id, _t, o) => { store.addSegments([line(id)]); return new Promise((r) => o.signal.addEventListener('abort', () => r(false), { once: true })) })
    store.updateMeeting(id, { transcriptionState: 'queued' })
    void jobs.pump()
    await vi.waitFor(() => expect(store.segments(id)).toHaveLength(1))
    onBattery = true; jobs.powerChanged()
    await vi.waitFor(() => expect(jobs.owns(id)).toBe(false))
    expect(store.meeting(id)).toMatchObject({ transcriptionState: 'waiting-power', transcriptionPending: true })
    expect(store.segments(id)).toHaveLength(1)
    expect(summarize).not.toHaveBeenCalled()
    transcribe.mockImplementationOnce(async (_id, _t, o) => { expect(o.fromMs).toEqual({ them: 100 }); store.addSegments([line(id, 100, 200, 'Rest')]); return true })
    onBattery = false; jobs.powerChanged()
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
    expect(store.segments(id).map((s) => s.text)).toEqual(['A line', 'Rest'])
    expect(summarize).toHaveBeenCalledTimes(1)
  })
  it('unplugged while the person’s own transcription runs: it keeps going', async () => {
    setup(); onBattery = false
    const jobs = make(), id = note().id
    let finish!: (v: boolean) => void
    transcribe.mockImplementationOnce(() => new Promise((r) => { finish = r }))
    await jobs.start(id, false, true)
    await vi.waitFor(() => expect(jobs.owns(id)).toBe(true))
    onBattery = true; jobs.powerChanged()
    expect(jobs.owns(id)).toBe(true)
    finish(true)
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
  })
  it('Stop on a meeting waiting for the charger stops it, and the stale label clears once nothing is left', async () => {
    setup()
    const jobs = make(), id = note().id
    store.updateMeeting(id, { transcriptionState: 'queued' })
    await jobs.pump()
    jobs.stop(id)
    expect(store.meeting(id)?.transcriptionState).toBe('stopped')
    const done = note().id
    store.updateMeeting(done, { transcriptionState: 'waiting-power', transcriptionPending: false })
    expect(store.clearFinishedTranscriptionStates()).toContain(done)
    expect(store.meeting(done)?.transcriptionState).toBeUndefined()
  })
})

describe('the recording widget', () => {
  const m = { id: 'm1', title: 'Standup', startedAt: 1000 }
  it('says live transcription stopped on battery, and nothing later replaces that', () => {
    const w = new WidgetModel('win32')
    w.start(m)
    w.warn('falling-behind')
    w.warn('battery-paused')
    w.warn('live-paused')
    w.warn('transcribe-failed')
    expect(w.view(2000)?.note?.text).toBe('Live transcription stopped because your computer is on battery. Yogurt will finish the transcript after the call.')
  })
  it('a call started on battery says so in its preview', () => {
    const w = new WidgetModel('linux')
    w.start({ ...m, transcriptionDeferred: true, transcriptionBattery: true })
    expect(w.view(2000)).toMatchObject({ transcriptionDeferred: true, transcriptionBattery: true })
    w.start(m)
    expect(w.view(2000)).not.toHaveProperty('transcriptionBattery')
  })
})

describe('an unplug during a call', () => {
  it('stops live only with During the call when plugged in, only for the call recorded live, once; plugging in never restarts it', () => {
    const store = openStore(':memory:'); cleanup.push(() => { if (activeMeeting()) stopMeeting(activeMeeting()!.id); store.close() })
    let settings: Settings = { transcriptionTiming: 'live' }
    initMeetings(store, () => settings, () => false)
    const monitor = fakePowerMonitor('ac')
    const info = vi.spyOn(console, 'info').mockImplementation(() => {}); cleanup.push(() => info.mockRestore())
    const power = createPower({ monitor, detect: async () => true }); cleanup.push(() => power.dispose())
    const stopLive = vi.fn(() => true), queue = { powerChanged: vi.fn() }
    cleanup.push(hookBatteryTranscription({ power, timing: () => transcriptionTimingSetting(settings), active: activeMeeting, stopLive, defer: deferActiveTranscription, queue }))
    const m = startMeeting({ title: 'Live', app: null, event: null })
    // During the call: the battery doesn't matter
    monitor.set('battery')
    expect(stopLive).not.toHaveBeenCalled()
    expect(store.meeting(m.id)?.transcriptionDeferred).toBeFalsy()
    expect(queue.powerChanged).toHaveBeenCalledTimes(1)
    monitor.set('ac')
    settings = { transcriptionTiming: 'live-on-power' }
    monitor.set('battery')
    expect(stopLive).toHaveBeenCalledExactlyOnceWith(m.id)
    expect(store.meeting(m.id)).toMatchObject({ transcriptionDeferred: true, powerDeferred: true })
    // plugged in, unplugged again: already after the call, nothing more to stop
    monitor.set('ac'); monitor.set('battery')
    expect(stopLive).toHaveBeenCalledTimes(1)
    expect(store.meeting(m.id)?.transcriptionDeferred).toBe(true)
    stopMeeting(m.id)
    monitor.set('ac'); monitor.set('battery')
    expect(stopLive).toHaveBeenCalledTimes(1)
    expect(queue.powerChanged).toHaveBeenCalledTimes(7)
  })
  it('with nothing recording, only the queue looks again', () => {
    const store = openStore(':memory:'); cleanup.push(() => store.close())
    initMeetings(store, () => ({ transcriptionTiming: 'live-on-power' }), () => false)
    const monitor = fakePowerMonitor('ac')
    const info = vi.spyOn(console, 'info').mockImplementation(() => {}); cleanup.push(() => info.mockRestore())
    const power = createPower({ monitor, detect: async () => true }); cleanup.push(() => power.dispose())
    const stopLive = vi.fn(() => true), defer = vi.fn(), queue = { powerChanged: vi.fn() }
    cleanup.push(hookBatteryTranscription({ power, timing: () => 'live-on-power', active: activeMeeting, stopLive, defer, queue }))
    monitor.set('battery')
    expect(stopLive).not.toHaveBeenCalled(); expect(defer).not.toHaveBeenCalled()
    expect(queue.powerChanged).toHaveBeenCalledTimes(1)
  })
})

describe('the after-call queue when the power flaps', () => {
  it('plugged in just as an unplug parked the work: it runs, it is not left waiting for the charger', async () => {
    const store = openStore(':memory:'); cleanup.push(() => store.close())
    let onBattery = false, plugInWhenParked = false
    const transcribe = vi.fn()
    const jobs: ReturnType<typeof createSavedTranscriptions> = createSavedTranscriptions({ store, ready: () => true, recording: () => false,
      tracks: async () => ({ them: (async function* () { yield new Float32Array(1600) })() }), transcribe, summarize: () => {},
      // the charger goes in at the very moment the stopped work is marked as waiting for it, before that pass is over
      changed: (id) => { if (plugInWhenParked && store.meeting(id)?.transcriptionState === 'waiting-power') { plugInWhenParked = false; onBattery = false; jobs.powerChanged() } },
      waitForPower: () => onBattery })
    cleanup.push(() => jobs.shutdown())
    const id = store.createMeeting({ title: 'Flap', startedAt: 1, endedAt: 2, state: 'stopped', attendees: [], eventId: null, app: null, transcriptionPending: true, transcriptionDeferred: true }).id
    transcribe.mockImplementationOnce(async (_id, _t, o) => new Promise((r) => o.signal.addEventListener('abort', () => r(false), { once: true })))
    transcribe.mockResolvedValue(true)
    store.updateMeeting(id, { transcriptionState: 'queued' })
    void jobs.pump()
    await vi.waitFor(() => expect(jobs.owns(id)).toBe(true))
    plugInWhenParked = true
    onBattery = true; jobs.powerChanged()
    await vi.waitFor(() => expect(store.meeting(id)?.transcriptionState).toBe('done'))
    expect(transcribe).toHaveBeenCalledTimes(2)
  })
})
