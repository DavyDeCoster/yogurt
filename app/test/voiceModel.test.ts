import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { voiceModel } from '../src/main/voices/model'
import type { VoiceModelState } from '../src/shared/beta'
import type { DownloadDeps, Progress } from '../src/main/downloader'
import bundled from '../../catalog/catalog.json'

const dirs: string[] = []
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })) })
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(yes => { resolve = yes })
  return { promise, resolve }
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'yogurt-voice-model-')); dirs.push(dir)
  const item = bundled.voices
  const download: DownloadDeps = {
    download: vi.fn(async (_url, folder, file) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, file), 'fake weights') }),
    freeDiskGB: async () => 500,
    hashFile: vi.fn(async () => item.sha256),
  }
  const changes: VoiceModelState[] = []
  return { dir, item, download, changed: (state: VoiceModelState) => changes.push(state), changes, on: () => true, log: () => {} }
}

it('maps off, waiting for setup, downloading and verified ready, including an existing model', async () => {
  const p = setup(), downloaded = deferred(), hashed = deferred()
  const write = p.download.download
  p.download.download = vi.fn(async (...args: Parameters<DownloadDeps['download']>) => { await downloaded.promise; await write(...args) })
  p.download.hashFile = vi.fn(async () => { await hashed.promise; return p.item.sha256 })
  let on = false, ready = false
  const model = voiceModel({ ...p, on: () => on, ready: () => ready })
  expect(model.state()).toEqual({ phase: 'off' })
  await model.ensure(); await model.retry()
  on = true
  expect(model.state()).toEqual({ phase: 'waiting' })
  await model.ensure(); await model.retry()
  expect(p.download.download).not.toHaveBeenCalled()
  ready = true
  const pending = model.ensure()
  expect(model.state()).toEqual({ phase: 'downloading', fraction: 0 })
  downloaded.resolve()
  await vi.waitFor(() => expect(p.download.hashFile).toHaveBeenCalled())
  expect(model.state().phase).toBe('downloading')
  expect(model.path()).toBeUndefined()
  hashed.resolve(); await pending
  expect(model.state()).toEqual({ phase: 'ready' })
  expect(voiceModel(p).state()).toEqual({ phase: 'ready' })
  on = false
  expect(model.state()).toEqual({ phase: 'off' })
  expect(model.path()).toBeDefined()
})

it('reports progress no more than once per 350 ms and publishes completion immediately', async () => {
  const p = setup(), done = deferred()
  let progress!: (value: Progress) => void
  const write = p.download.download
  p.download.download = async (...args) => { progress = args[3]; await done.promise; await write(...args) }
  const started = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(started)
  const model = voiceModel(p), pending = model.ensure()
  await vi.waitFor(() => expect(progress).toBeDefined())
  for (let ms = 0; ms <= 1000; ms += 10) {
    now.mockReturnValue(started + ms)
    progress({ fraction: ms / 1000, etaSec: 1 })
  }
  expect(p.changes.filter(s => s.phase === 'downloading')).toHaveLength(3)
  expect(model.state()).toEqual({ phase: 'downloading', fraction: 1 })
  done.resolve(); await pending
  expect(p.changes.at(-1)).toEqual({ phase: 'ready' })
})

it('shows offline failure and retries immediately without another download loop or wait', async () => {
  vi.useFakeTimers()
  const p = setup(), done = deferred(), write = p.download.download
  const download = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed'))
    .mockImplementation(async (...args: Parameters<DownloadDeps['download']>) => { await done.promise; await write(...args) })
  p.download.download = download
  const model = voiceModel(p), pending = model.ensure()
  await vi.advanceTimersByTimeAsync(0)
  expect(model.state()).toEqual({ phase: 'failed' })
  expect(vi.getTimerCount()).toBe(1)
  expect(model.retry()).toBe(pending)
  expect(model.retry()).toBe(pending)
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
  expect(model.state().phase).toBe('downloading')
  expect(download).toHaveBeenCalledTimes(2)
  expect(model.retry()).toBe(pending)
  done.resolve(); await pending
  expect(download).toHaveBeenCalledTimes(2)
  expect(model.state()).toEqual({ phase: 'ready' })
})

it('does not retry in the background after the toggle is turned off', async () => {
  vi.useFakeTimers()
  const p = setup()
  let on = true
  p.download.download = vi.fn().mockRejectedValue(new TypeError('offline'))
  const model = voiceModel({ ...p, on: () => on }), pending = model.ensure()
  await vi.advanceTimersByTimeAsync(0)
  expect(model.state().phase).toBe('failed')
  on = false
  await model.retry()
  await vi.advanceTimersByTimeAsync(60_000); await pending
  expect(p.download.download).toHaveBeenCalledTimes(1)
  expect(model.state().phase).toBe('off')
})
