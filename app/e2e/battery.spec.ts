import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// During the call when plugged in, and Wait for the charger, in the real app with the fake recorder, transcriber and
// notes model, on each computer the CI has. YOGURT_FAKE_POWER says whether the computer has a battery and is plugged in;
// __fake__.power('battery' | 'ac') unplugs it or plugs it in, the way Electron says it.
const main = join(import.meta.dirname, '../out/main/index.js')
const platforms = process.platform === 'darwin' ? ['darwin', 'win32', 'linux'] : [process.platform]
type Power = 'none' | 'ac' | 'battery'
const launch = async (platform: string, power: Power, settings: Record<string, unknown> = {}) => {
  const profile = mkdtempSync(join(tmpdir(), 'yogurt-battery-'))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ welcomed: true, ...settings }))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_FAKE_PLATFORM: platform, YOGURT_FAKE_POWER: power, YOGURT_USER_DATA: profile } })
  const page = await app.firstWindow()
  await expect(page.getByTestId('home')).toBeVisible({ timeout: 15_000 })
  return { app, page }
}
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>
const unplug = (app: ElectronApplication) => fake(app, 'power', 'battery')
const plugIn = (app: ElectronApplication) => fake(app, 'power', 'ac')
const record = async (page: Page) => {
  // from Home, wherever the test was
  await page.evaluate(() => window.yogurt.nav.go(''))
  await expect(page.getByTestId('home')).toBeVisible()
  await page.getByTestId('new-note').click()
  await expect(page.getByTestId('note-state')).toHaveAttribute('data-state', 'recording')
  return (await page.evaluate(() => window.yogurt.nav.current())).slice('/note/'.length)
}
const lines = (page: Page, id: string) => page.evaluate(id => window.yogurt.transcript.get(id), id)
const widgetNote = (page: Page) => page.evaluate(async () => (await window.yogurt.widget.state())?.note?.text ?? null)
const meeting = (page: Page, id: string) => page.evaluate(id => window.yogurt.meetings.get(id), id) as Promise<{ transcriptionDeferred?: boolean; powerDeferred?: boolean; transcriptionState?: string } | null>
const settings = async (app: ElectronApplication, page: Page) => {
  await fake(app, 'go', '/settings/recording')
  await expect(page.getByTestId('settings-transcription-timing')).toBeEnabled()
}
const options = (page: Page) => page.getByTestId('settings-transcription-timing').locator('option').evaluateAll(o => o.map(x => (x as HTMLOptionElement).value))
const STOPPED = 'Live transcription stopped because your computer is on battery. Yogurt will finish the transcript after the call.'
const STARTED = 'Your computer is on battery, so Yogurt will transcribe this call after you stop recording.'

for (const platform of platforms) {
  test(`battery on ${platform}: a computer without a battery never shows the battery choices`, async () => {
    const { app, page } = await launch(platform, 'none', { transcriptionTiming: 'live-on-power', waitForCharger: true })
    try {
      await settings(app, page)
      expect(await options(page)).toEqual(['live', 'after-call', 'manual'])
      // saved on a laptop, opened on a desktop: it behaves and shows as During the call
      await expect(page.getByTestId('settings-transcription-timing')).toHaveValue('live')
      await expect(page.getByTestId('settings-wait-for-charger-row')).toHaveCount(0)
      const id = await record(page)
      await page.getByTestId('note-transcript-toggle').click()
      await expect(page.getByTestId('transcript-line').first()).toBeVisible({ timeout: 20_000 })
      expect((await meeting(page, id))?.transcriptionDeferred).toBeFalsy()
      await page.getByTestId('note-stop').click()
      await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    } finally { await app.close() }
  })

  test(`battery on ${platform}: Settings offers the choice and the switch on a laptop, and hides the switch for Manually`, async () => {
    const { app, page } = await launch(platform, 'ac')
    try {
      await settings(app, page)
      expect(await options(page)).toEqual(['live', 'live-on-power', 'after-call', 'manual'])
      await page.getByTestId('settings-transcription-timing').selectOption('live-on-power')
      await expect(page.locator('#transcription-timing-description')).toHaveText('Yogurt transcribes while you record when your computer is plugged in, and after you stop recording when it is on battery.')
      const toggle = page.getByTestId('settings-wait-for-charger')
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await page.screenshot({ path: test.info().outputPath(`battery-settings-${platform}.png`), animations: 'disabled' })
      await page.getByTestId('settings-transcription-timing').selectOption('manual')
      await expect(page.getByTestId('settings-wait-for-charger-row')).toHaveCount(0)
      await page.getByTestId('settings-transcription-timing').selectOption('after-call')
      await expect(page.getByTestId('settings-wait-for-charger')).toHaveAttribute('aria-checked', 'true')
      const saved = await page.evaluate(() => window.yogurt.settings.get())
      expect(saved).toMatchObject({ transcriptionTiming: 'after-call', waitForCharger: true, hasBattery: true })
      // the search finds the switch, by its name and by battery
      const filter = page.getByRole('textbox', { name: 'Search settings' })
      const sidebar = page.locator('#workspace-sidebar')
      for (const words of ['charger', 'battery']) {
        await filter.fill(words)
        await expect(sidebar.getByRole('button', { name: 'Wait for the charger to transcribe', exact: true })).toBeVisible()
      }
      await sidebar.getByRole('button', { name: 'Wait for the charger to transcribe', exact: true }).click()
      await expect(page.getByTestId('settings-wait-for-charger')).toBeFocused()
    } finally { await app.close() }
  })

  test(`battery on ${platform}: plugged in it is live; unplugged partway, live stops, says why, and the rest comes after the call`, async () => {
    const { app, page } = await launch(platform, 'ac', { transcriptionTiming: 'live-on-power' })
    try {
      const id = await record(page)
      await page.getByTestId('note-transcript-toggle').click()
      // unplugged as soon as the first line is in: the fake call still says more after that (at 10.5 s and 13.3 s)
      await expect.poll(async () => (await lines(page, id)).length, { timeout: 20_000 }).toBeGreaterThan(0)
      expect((await meeting(page, id))?.transcriptionDeferred).toBeFalsy()
      await unplug(app)
      const unpluggedAt = await page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0)
      await expect.poll(() => widgetNote(page)).toBe(STOPPED)
      await expect(page.getByTestId('transcription-battery')).toHaveText(STOPPED)
      expect(await meeting(page, id)).toMatchObject({ transcriptionDeferred: true, powerDeferred: true })
      await page.screenshot({ path: test.info().outputPath(`battery-unplugged-${platform}.png`), animations: 'disabled' })
      // nothing more comes live, even once plugged in again: the whole fake call plays out with no line said after the
      // unplug (a reading already sent when it came may still land, so a second of grace)
      await plugIn(app)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0), { timeout: 30_000 }).toBeGreaterThan(16_000)
      const afterUnplug = (said: { startMs: number }[]) => said.filter(l => l.startMs > unpluggedAt + 1000)
      expect(afterUnplug(await lines(page, id))).toEqual([])
      expect(await widgetNote(page)).toBe(STOPPED)
      await page.getByTestId('note-stop').click()
      // the recording gives what was said after the unplug, once the call is over
      if (unpluggedAt + 1000 < 13_300) await expect.poll(async () => afterUnplug(await lines(page, id)).length, { timeout: 30_000 }).toBeGreaterThan(0)
      await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
      await expect(page.getByTestId('note-enhanced-editor')).not.toBeEmpty()
      await expect.poll(async () => (await meeting(page, id))?.transcriptionState).toBe('done')
    } finally { await app.close() }
  })

  test(`battery on ${platform}: a call started on battery is transcribed after it, and the note and widget say why`, async () => {
    const { app, page } = await launch(platform, 'battery', { transcriptionTiming: 'live-on-power' })
    try {
      const id = await record(page)
      await expect(page.getByTestId('transcript-empty')).toContainText(STARTED)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.transcriptionBattery ?? false)).toBe(true)
      await page.screenshot({ path: test.info().outputPath(`battery-started-${platform}.png`), animations: 'disabled' })
      // plugging in mid-call doesn't bring live back
      await plugIn(app)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0), { timeout: 15_000 }).toBeGreaterThan(5000)
      expect(await lines(page, id)).toHaveLength(0)
      await page.getByTestId('note-stop').click()
      await expect.poll(async () => (await lines(page, id)).length, { timeout: 30_000 }).toBeGreaterThan(0)
      await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    } finally { await app.close() }
  })

  test(`battery on ${platform}: Wait for the charger holds after-call work on battery; Transcribe now and plugging in both run it`, async () => {
    const { app, page } = await launch(platform, 'battery', { transcriptionTiming: 'after-call', waitForCharger: true })
    try {
      // first call: plugged in later
      const first = await record(page)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0), { timeout: 15_000 }).toBeGreaterThan(4000)
      await page.getByTestId('note-stop').click()
      const notice = page.getByTestId('transcription-notice')
      await expect(notice).toHaveAttribute('data-state', 'waiting-power', { timeout: 15_000 })
      await expect(notice).toContainText('Waiting for the charger')
      await expect(page.getByTestId('transcription-stop')).toContainText('Waiting for the charger')
      await page.screenshot({ path: test.info().outputPath(`battery-waiting-${platform}.png`), animations: 'disabled' })
      expect(await lines(page, first)).toHaveLength(0)
      expect((await page.evaluate(id => window.yogurt.notes.get(id), first)).status).toBe('idle')
      // second call: the person transcribes it now, on battery
      const second = await record(page)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0), { timeout: 15_000 }).toBeGreaterThan(4000)
      await page.getByTestId('note-stop').click()
      await expect(page.getByTestId('transcription-notice')).toHaveAttribute('data-state', 'waiting-power', { timeout: 15_000 })
      await page.getByRole('button', { name: 'Transcribe now', exact: true }).click()
      await expect.poll(async () => (await lines(page, second)).length, { timeout: 30_000 }).toBeGreaterThan(0)
      await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
      // the first is still waiting until the charger
      expect(await lines(page, first)).toHaveLength(0)
      expect((await meeting(page, first))?.transcriptionState).toBe('waiting-power')
      await plugIn(app)
      await expect.poll(async () => (await lines(page, first)).length, { timeout: 30_000 }).toBeGreaterThan(0)
      await expect.poll(async () => (await page.evaluate(id => window.yogurt.notes.get(id), first)).status, { timeout: 30_000 }).toBe('done')
    } finally { await app.close() }
  })

  test(`battery on ${platform}: Wait for the charger off, or plugged in, nothing waits (and During the call ignores the battery)`, async () => {
    const { app, page } = await launch(platform, 'battery', { transcriptionTiming: 'after-call' })
    try {
      const id = await record(page)
      await expect.poll(() => page.evaluate(async () => (await window.yogurt.widget.state())?.elapsedMs ?? 0), { timeout: 15_000 }).toBeGreaterThan(4000)
      await page.getByTestId('note-stop').click()
      await expect.poll(async () => (await lines(page, id)).length, { timeout: 30_000 }).toBeGreaterThan(0)
      await page.evaluate(() => window.yogurt.settings.setTranscriptionTiming('live'))
      const live = await record(page)
      await page.getByTestId('note-transcript-toggle').click()
      await expect(page.getByTestId('transcript-line').first()).toBeVisible({ timeout: 20_000 })
      await unplug(app); await plugIn(app); await unplug(app)
      expect((await meeting(page, live))?.transcriptionDeferred).toBeFalsy()
      expect(await widgetNote(page)).not.toBe(STOPPED)
      await page.getByTestId('note-stop').click()
    } finally { await app.close() }
  })

  test(`battery on ${platform}: break it — the power flapping during and after a call loses nothing and runs nothing twice`, async () => {
    const { app, page } = await launch(platform, 'ac', { transcriptionTiming: 'live-on-power', waitForCharger: true })
    try {
      const id = await record(page)
      await page.getByTestId('note-transcript-toggle').click()
      await expect(page.getByTestId('transcript-line').first()).toBeVisible({ timeout: 20_000 })
      for (let i = 0; i < 10; i++) { await unplug(app); await plugIn(app) }
      await unplug(app)
      await expect.poll(() => widgetNote(page)).toBe(STOPPED)
      // the setting changed mid-call doesn't undo the stop
      await page.evaluate(() => window.yogurt.settings.setTranscriptionTiming('live'))
      await plugIn(app); await unplug(app)
      await page.getByTestId('note-stop').click()
      // on battery with the charger switch on: the rest waits
      await expect.poll(async () => (await meeting(page, id))?.transcriptionState, { timeout: 15_000 }).toBe('waiting-power')
      const partial = (await lines(page, id)).length
      for (let i = 0; i < 5; i++) { await plugIn(app); await unplug(app) }
      await plugIn(app)
      await expect.poll(async () => (await meeting(page, id))?.transcriptionState, { timeout: 30_000 }).toBe('done')
      const all = await lines(page, id)
      expect(all.length).toBeGreaterThanOrEqual(partial)
      // no line twice, whatever stopped and started
      const keys = all.map(l => `${l.track}:${l.startMs}`)
      expect(new Set(keys).size).toBe(keys.length)
      await expect(page.getByTestId('note-enhanced')).toHaveAttribute('data-status', 'done', { timeout: 30_000 })
    } finally { await app.close() }
  })
}
