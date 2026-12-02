import { utilityProcess } from 'electron'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type { TellApart } from './index'
import type { EmbedRequest, VoicesEvent } from './worker'

/**
 * Where sherpa-onnx's addon and the libraries beside it are on disk (outside app.asar, see asarUnpack), or undefined
 * when the package isn't there. Linux finds libonnxruntime.so through LD_LIBRARY_PATH; a Mac and Windows look next to
 * the addon by themselves.
 */
export function nativeDir(platform: string = process.platform, arch: string = process.arch, resolve: (id: string) => string = createRequire(import.meta.url).resolve): string | undefined {
  try {
    return dirname(resolve(`sherpa-onnx-${platform === 'win32' ? 'win' : platform}-${arch}/package.json`)).replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
  } catch { return undefined }
}

/** the worker's environment: Linux is told where the addon's libraries are */
export function workerEnv(env: NodeJS.ProcessEnv, platform: string = process.platform, dir = nativeDir(platform)): NodeJS.ProcessEnv {
  if (platform !== 'linux' || !dir) return env
  return { ...env, LD_LIBRARY_PATH: [dir, env.LD_LIBRARY_PATH].filter(Boolean).join(':') }
}

/**
 * One recording's voices told apart in a utility process of its own (worker.ts), gone when it is done. Stopped (a
 * recording started on a small Mac, the meeting deleted): the process is killed and this rejects.
 * workerPath: the worker's bundle (out/main/voices.js).
 */
export const voicesProcess = (workerPath: string): TellApart => (request, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(new Error('stopped')); return }
  const proc = utilityProcess.fork(workerPath, [], { serviceName: 'Yogurt Voices', env: workerEnv(process.env) })
  let done = false, logged = 0
  const end = (fn: () => void) => { if (done) return; done = true; signal.removeEventListener('abort', stop); proc.kill(); fn() }
  const stop = () => end(() => reject(new Error('stopped')))
  signal.addEventListener('abort', stop)
  proc.on('message', (e: VoicesEvent) => {
    // main.log says how far a long recording has been read, every ten minutes of it
    if (e.type === 'progress') { if (e.seconds - logged >= 600) { logged = e.seconds; console.info(`voices: ${Math.round(e.seconds / 60)} min read`) } return }
    if (e.type === 'result') end(() => resolve(e))
    else end(() => reject(new Error(e.type === 'error' ? e.message : 'an answer that was not asked for')))
  })
  proc.on('exit', code => end(() => reject(new Error(`the voices process ended (${code})`))))
  proc.postMessage(request)
})

/**
 * A round of embedding while a meeting is recorded (precompute.ts): the same worker in a process of its own, there
 * for the round only. The model loads in a tenth of a second, so nothing is kept loaded between rounds: about 270 MB
 * for the seconds a round takes, and none the rest of the time.
 */
export const embedProcess = (workerPath: string) => (request: EmbedRequest): Promise<Array<[string, Float32Array]>> => new Promise((resolve, reject) => {
  const proc = utilityProcess.fork(workerPath, [], { serviceName: 'Yogurt Voices', env: workerEnv(process.env) })
  let done = false
  const end = (fn: () => void) => { if (done) return; done = true; proc.kill(); fn() }
  proc.on('message', (e: VoicesEvent) => end(() => (e.type === 'embedded' ? resolve(e.windows) : reject(new Error(e.type === 'error' ? e.message : 'an answer that was not asked for')))))
  proc.on('exit', code => end(() => reject(new Error(`the voices process ended (${code})`))))
  proc.postMessage(request)
})
