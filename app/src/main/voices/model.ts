import type { CatalogVoices } from '@yogurt/picker'
import { join } from 'node:path'
import { ensureFile, fileNameFor, isVerified, type DownloadDeps } from '../downloader'
import type { VoiceModelState } from '../../shared/beta'

/** a failed download is tried again after a minute, five, then every ten (it picks up where it stopped) */
const RETRY_MS = [60_000, 5 * 60_000, 10 * 60_000]

/**
 * The voice model (the catalog's `voices`): fetched in the background once recording works, like the other models
 * that come after the first one, and checked against its pinned sha256. Meetings that end before it is in are not
 * told apart. Nothing is fetched while telling speakers apart is off.
 */
export function voiceModel(p: {
  /** left out: this catalog has no voice model, and nobody is told apart */
  item: CatalogVoices | undefined
  /** the models folder; the file goes in its voices folder */
  dir: string
  download: DownloadDeps
  /** telling speakers apart is on in Settings */
  on: () => boolean
  /** recording is set up, so background downloads may start */
  ready?: () => boolean
  changed?: (state: VoiceModelState) => void
  retryMs?: number[]
  log?: (msg: string) => void
}) {
  const log = p.log ?? ((s: string) => console.info(s))
  const dir = join(p.dir, 'voices')
  const fileName = p.item && fileNameFor(p.item.url)
  const sha = p.item?.sha256
  const path = () => (fileName && isVerified(dir, fileName, sha) ? join(dir, fileName) : undefined)
  let fetching: Promise<void> | undefined
  let current: VoiceModelState = { phase: 'waiting' }
  let wake: (() => void) | undefined
  const state = (): VoiceModelState => !p.on() ? { phase: 'off' } : path() ? { phase: 'ready' } : current
  const set = (next: VoiceModelState) => { current = next; p.changed?.(state()) }
  return {
    state,
    /** where the file goes, here or not (the Models list in Settings counts it and its download) */
    file: fileName ? join(dir, fileName) : undefined,
    /** where the model is, once it is downloaded and checked */
    path,
    /** downloads it unless it is here, off, or already on its way; resolves when it is in (or there is nothing to do) */
    ensure(): Promise<void> {
      const item = p.item
      if (!item || !fileName || !sha || !p.on() || p.ready?.() === false || path()) return Promise.resolve()
      return fetching ??= (async () => {
        const waits = p.retryMs ?? RETRY_MS
        log(`voices: downloading the voice model ${fileName} (${Math.round(item.bytes / 1e6)} MB)`)
        for (let i = 0; ; i++) {
          set({ phase: 'downloading', fraction: 0 })
          let reported = Date.now()
          try {
            await ensureFile({ url: item.url, sha256: sha, sizeGB: item.bytes / 1e9, dir, fileName, onProgress: ({ fraction }) => {
              current = { phase: 'downloading', fraction }
              if (Date.now() - reported >= 350) { reported = Date.now(); p.changed?.(state()) }
            } }, p.download)
            set({ phase: 'ready' })
            log('voices: the voice model is in'); return
          } catch (err) {
            console.warn('the voice model did not download yet, trying again', err)
          }
          // Set the wake-up before publishing failure so an immediate retry cannot be lost.
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => { wake = undefined; resolve() }, waits[Math.min(i, waits.length - 1)])
            wake = () => { clearTimeout(timer); wake = undefined; resolve() }
            set({ phase: 'failed' })
          })
          if (!p.on() || p.ready?.() === false) return
        }
      })().finally(() => { fetching = undefined })
    },
    /** retry now, reusing the same download and its partial file */
    retry(): Promise<void> {
      if (!p.on() || p.ready?.() === false) return Promise.resolve()
      wake?.()
      return this.ensure()
    },
  }
}
