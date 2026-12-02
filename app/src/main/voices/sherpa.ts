import { createRequire } from 'node:module'
import { RATE, type Engine } from './run'

/** NVIDIA TitaNet through sherpa-onnx: what a stretch of 16 kHz speech sounds like, as a vector. For the utility processes only */
export function sherpaEngine(model: string, threads: number): Engine {
  // loaded here, not at the top: a missing native library becomes an error message, not a crash before listening
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node')
  const extractor = new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: threads, debug: 0 })
  return {
    embed: samples => {
      const stream = extractor.createStream()
      stream.acceptWaveform({ samples, sampleRate: RATE })
      stream.inputFinished()
      // copied, not handed over: Electron's processes refuse memory owned by a native addon ("External buffers are not allowed")
      return Float32Array.from(extractor.compute(stream, false))
    },
  }
}
