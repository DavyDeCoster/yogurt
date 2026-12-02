import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Gemma4ChatWrapper, HarmonyChatWrapper, type LlamaChatSessionOptions, type GgufMetadataGeneral } from 'node-llama-cpp'
import { GemmaTools } from '../src/engine/gemmaTools'
import { askTools } from '../src/main/library/agentTools'
import type { AgentRequest } from '../src/main/library/agent'
import { createLlm } from '../src/engine/llm'

const fake = vi.hoisted(() => ({ architecture: 'gemma4', general: {} as Partial<GgufMetadataGeneral>, agentText: 'Answer', agentWrappers: [] as import('node-llama-cpp').ChatWrapper[], agentOptions: [] as any[], agentHistories: [] as unknown[], sessions: [] as unknown[], loads: [] as unknown[], llamas: [] as unknown[], disposed: 0, contextFails: 0, loadFails: 0, contextError: undefined as (() => Error) | undefined, warmFails: 0, embedFails: 0, embedReadFails: 0, vram: { total: 0, unifiedSize: 0 }, caps: [] as unknown[] }))
vi.mock('node-llama-cpp', async (original) => {
  const actual = await original<typeof import('node-llama-cpp')>()
  const sequence = { contextTokens: [], tokenMeter: { usedInputTokens: 0, usedOutputTokens: 0 }, evaluateWithoutGeneratingNewTokens: async () => { if (fake.warmFails > 0) { fake.warmFails--; throw new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory') } } }
  return {
    ...actual,
    getLlama: async (opts?: { gpu?: false }) => (fake.llamas.push(opts), { gpu: opts?.gpu === false ? false : 'vulkan', getVramState: async () => ({ ...fake.vram, free: fake.vram.total, used: 0 }), setVramCap: async (b: number) => { fake.caps.push(b) }, getGpuDeviceNames: async () => [], loadModel: async (o: { gpuLayers?: unknown }) => {
      fake.loads.push(o.gpuLayers)
      if (fake.loadFails > 0 && o.gpuLayers !== 0) { fake.loadFails--; throw new Error('Failed to load model') }
      return {
        fileInfo: { metadata: { general: { ...fake.general, architecture: fake.architecture } } }, gpuLayers: o.gpuLayers === 0 || opts?.gpu === false ? 0 : 20,
        tokenize: () => [], dispose: async () => { fake.disposed++ }, trainContextSize: 2048,
        createEmbeddingContext: async () => {
          if (fake.embedFails > 0 && opts?.gpu !== false) { fake.embedFails--; throw new actual.InsufficientMemoryError('A context size of 2048 is too large for the available VRAM (VRAM cap is set)') }
          return { getEmbeddingFor: async () => { if (fake.embedReadFails > 0) { fake.embedReadFails--; throw new Error('vk::Device::allocateMemory: ErrorOutOfDeviceMemory') } return { vector: [1, 2] } }, dispose: async () => {} }
        },
        createContext: async () => {
          if (fake.contextFails > 0) { fake.contextFails--; throw fake.contextError?.() ?? new actual.InsufficientMemoryError('A context size of 8192 is too large for the available VRAM') }
          return { contextSize: 8192, getSequence: () => sequence, dispose: async () => {} }
        },
      }
    } }),
    LlamaChat: class {
      chatWrapper: import('node-llama-cpp').ChatWrapper
      constructor(options: LlamaChatSessionOptions) { fake.sessions.push(options); this.chatWrapper = typeof options.chatWrapper === 'object' ? options.chatWrapper : new actual.HarmonyChatWrapper() }
      async generateResponse(history: AgentRequest['history'], options: any) {
        fake.agentWrappers.push(this.chatWrapper); fake.agentOptions.push(options); fake.agentHistories.push(history)
        this.chatWrapper.generateContextState({ chatHistory: history, availableFunctions: options.functions })
        sequence.tokenMeter.usedInputTokens += 7; sequence.tokenMeter.usedOutputTokens += 3
        for (const chunk of fake.agentText.match(/.{1,3}/gs) ?? []) options.onTextChunk(chunk)
        return { response: fake.agentText, metadata: { stopReason: options.abortOnNonText ? 'eogToken' : 'functionCalls' }, lastEvaluation: { cleanHistory: history }, functionCalls: options.abortOnNonText ? [] : [{ functionName: 'get_summary', params: { meeting_id: 'fixture' }, raw: ['raw call'] }] }
      }
      dispose() {}
    },
    LlamaChatSession: class {
      constructor(options: LlamaChatSessionOptions) { fake.sessions.push(options) }
      setChatHistory() {}
      async preloadPrompt() {}
      async prompt() { return '' }
      dispose() {}
    },
  }
})

beforeEach(() => { fake.general = {}; fake.agentText = 'Answer'; fake.sessions.length = 0; fake.loads.length = 0; fake.llamas.length = 0; fake.disposed = 0; fake.contextFails = 0; fake.loadFails = 0; fake.contextError = undefined; fake.warmFails = 0; fake.embedFails = 0; fake.embedReadFails = 0; fake.vram = { total: 0, unifiedSize: 0 }; fake.caps.length = 0 })

describe('model prompt wrapper', () => {
  it.each(['gemma4', 'qwen3', 'gpt-oss'])('preload and answers use the same format for %s', async (architecture) => {
    fake.architecture = architecture
    const llm = createLlm()
    await llm.load('fixture.gguf', 8192, 8192)
    const messages = [{ role: 'user' as const, content: 'Synthetic transcript.' }]
    await llm.preload(messages)
    await llm.chat({ messages, thoughtBudget: 0 }, () => {})
    expect(fake.sessions).toHaveLength(2)
    for (const { chatWrapper } of fake.sessions as LlamaChatSessionOptions[]) {
      if (architecture === 'gemma4') {
        expect(chatWrapper).toBeInstanceOf(Gemma4ChatWrapper)
        const wrapper = chatWrapper as Gemma4ChatWrapper
        expect(wrapper.reasoning).toBe(false)
        const context = wrapper.generateContextState({ chatHistory: [{ type: 'user', text: 'Synthetic transcript.' }, { type: 'model', response: [] }] }).contextText.toString()
        expect(context).toContain('<|turn>user\nSynthetic transcript.')
        expect(context).not.toContain('<|think|>')
      } else expect(chatWrapper ?? 'auto').toBe('auto')
    }
    await llm.unload()
  })
})

describe('too little room on the graphics card for the notes', () => {
  it('loads once, as before, when the context fits', async () => {
    const llm = createLlm()
    expect(await llm.load('fixture.gguf', 32768, 8192)).toMatchObject({ gpu: 'vulkan', gpuLayers: 20 })
    expect(fake.loads).toEqual([undefined])
  })
  it('loads again with room left for the notes on the card, when the context did not fit', async () => {
    fake.contextFails = 1
    const llm = createLlm()
    await llm.load('fixture.gguf', 32768, 8192)
    expect(fake.loads).toEqual([undefined, { fitContext: { contextSize: 8192 } }])
    expect(fake.disposed).toBe(1)
  })
  it('runs on the processor alone when even that does not fit', async () => {
    fake.contextFails = 2
    const llm = createLlm()
    expect(await llm.load('fixture.gguf', 32768, 8192)).toMatchObject({ gpu: false, gpuLayers: 0 })
    expect(fake.loads).toEqual([undefined, { fitContext: { contextSize: 8192 } }, 0])
  })
  it('with graphics that say they have no room even with no layers on them (an Intel Arc, #57), runs with the graphics off', async () => {
    fake.contextFails = 3
    const r = await createLlm().load('fixture.gguf', 32768, 8192)
    expect(r).toMatchObject({ gpu: false, gpuLayers: 0 })
    expect(fake.llamas.at(-1)).toEqual({ gpu: false })
  })
  it('gives up when the processor alone does not fit either', async () => {
    fake.contextFails = 4
    await expect(createLlm().load('fixture.gguf', 32768, 8192)).rejects.toThrow(/too large/)
  })
  it('a model too big for the card that fails to load at all loads again with fewer layers there (#37)', async () => {
    fake.loadFails = 1
    const llm = createLlm()
    expect(await llm.load('fixture.gguf', 32768, 8192)).toMatchObject({ gpu: 'vulkan', gpuLayers: 20 })
    expect(fake.loads).toEqual([undefined, { fitContext: { contextSize: 8192 } }])
  })
  it('falls back to the processor when the model fails to load on the card twice', async () => {
    fake.loadFails = 2
    expect(await createLlm().load('fixture.gguf', 32768, 8192)).toMatchObject({ gpu: false, gpuLayers: 0 })
    expect(fake.loads).toEqual([undefined, { fitContext: { contextSize: 8192 } }, 0])
  })
  it('another error is not retried', async () => {
    fake.contextFails = 1; fake.contextError = () => new Error('bad file')
    await expect(createLlm().load('fixture.gguf', 32768, 8192)).rejects.toThrow('bad file')
    expect(fake.loads).toEqual([undefined])
  })
})

describe('the card\'s real memory, and fewer layers after it ran out (#165)', () => {
  it('a card next to built-in graphics: the model plans for the card\'s own memory only', async () => {
    fake.vram = { total: 21.2 * 1024 ** 3, unifiedSize: 17.2 * 1024 ** 3 }
    await createLlm({ platform: 'win32' }).load('fixture.gguf', 32768, 8192)
    expect(fake.caps).toHaveLength(1)
    expect(fake.caps[0]).toBeLessThan(4 * 1024 ** 3)
    // the check of the graphics still reports them as found: the picker needs the whole picture
    const llm = createLlm({ platform: 'win32' })
    fake.llamas.length = 0
    expect(await llm.probe()).toMatchObject({ vramTotalGB: 21.2 * 1024 ** 3 / 1e9, unifiedGB: 17.2 * 1024 ** 3 / 1e9 })
    // a Mac: as before
    fake.caps.length = 0
    await createLlm({ platform: 'darwin' }).load('fixture.gguf', 32768, 8192)
    expect(fake.caps).toHaveLength(0)
  })
  it('with a cap from the engine: never more layers than that, then fewer, then the processor', async () => {
    fake.contextFails = 2
    expect(await createLlm().load('fixture.gguf', 32768, 8192, 21)).toMatchObject({ gpu: false, gpuLayers: 0 })
    expect(fake.loads).toEqual([{ max: 21 }, { max: 21, fitContext: { contextSize: 8192 } }, 0])
  })
  it('a cap of none: the processor alone, the graphics never touched', async () => {
    expect(await createLlm().load('fixture.gguf', 32768, 8192, 0)).toMatchObject({ gpu: false, gpuLayers: 0 })
    expect(fake.llamas).toEqual([{ gpu: false }])
  })
  it('running out at the first words read in: loaded again with fewer layers', async () => {
    fake.warmFails = 1
    expect(await createLlm().load('fixture.gguf', 32768, 8192)).toMatchObject({ gpu: 'vulkan', gpuLayers: 20 })
    expect(fake.loads).toEqual([undefined, { fitContext: { contextSize: 8192 } }])
  })
})

describe('the embedding model when the card is full (#190)', () => {
  it('loads once, on the card, when it fits', async () => {
    expect(await createLlm().embed('embed.gguf', ['a'])).toEqual([[1, 2]])
    expect(fake.loads).toEqual([undefined])
  })
  // no layers on a full card still failed the same way (node-llama-cpp checks the card's room even then): straight to the processor
  it('its context not fitting next to the notes model: the processor alone', async () => {
    fake.embedFails = 1
    expect(await createLlm().embed('embed.gguf', ['a', 'b'])).toEqual([[1, 2], [1, 2]])
    expect(fake.loads).toEqual([undefined, undefined])
    expect(fake.llamas.at(-1)).toEqual({ gpu: false })
    expect(fake.disposed).toBe(1)
  })
  it('a model that fails to load on the card: the processor alone', async () => {
    fake.loadFails = 1
    expect(await createLlm().embed('embed.gguf', ['a'])).toEqual([[1, 2]])
    expect(fake.loads).toEqual([undefined, undefined])
    expect(fake.llamas.at(-1)).toEqual({ gpu: false })
  })
  it('running out of memory at the first text: the processor alone', async () => {
    fake.embedReadFails = 1
    expect(await createLlm().embed('embed.gguf', ['a'])).toEqual([[1, 2]])
    expect(fake.loads).toEqual([undefined, undefined])
    expect(fake.llamas.at(-1)).toEqual({ gpu: false })
  })
})

describe('what the engine says goes to the log it is given (main.log, #190)', () => {
  it('the fallback and the graphics memory it plans for', async () => {
    fake.vram = { total: 16 * 1024 ** 3, unifiedSize: 0 }
    fake.embedFails = 1
    const lines: [string, string][] = []
    await createLlm({ platform: 'linux', log: (level, text) => lines.push([level, text]) }).embed('embed.gguf', ['a'])
    expect(lines.map(([l, t]) => [l, t.split(' (')[0].split(';')[0]])).toEqual([
      ['info', expect.stringMatching(/^notes engine: plans for [\d.]+ GiB of graphics memory$/)],
      ['warn', 'the embedding model did not fit on the graphics'],
    ])
    expect(lines[1][1]).toContain('A context size of 2048 is too large')
  })
})


it('uses native constrained functions, preserves raw calls and keeps definitions on the final turn', async () => {
  fake.architecture = 'gemma4'; fake.agentOptions.length = 0; fake.agentHistories.length = 0
  const llm = createLlm()
  await llm.load('fixture.gguf', 8192, 8192)
  try {
    const history: AgentRequest['history'] = [{ type: 'user', text: 'Fixture question' }, { type: 'model', response: [] }]
    const tokens: string[] = []
    const result = await llm.agent({ history, tools: askTools, maxTokens: 1024 }, t => tokens.push(t))
    expect(result).toMatchObject({ read: 7, written: 3, calls: [{ name: 'get_summary', args: { meeting_id: 'fixture' }, raw: ['raw call'] }] })
    expect(result.history).toBe(history)
    expect(result.unparsedToolSyntax).toBe(false)
    expect((fake.sessions.at(-1) as LlamaChatSessionOptions).chatWrapper).toBeInstanceOf(GemmaTools)
    fake.agentText = '<|tool_call>call:get_summary{}<tool_call|>'
    const unparsed = await llm.agent({ history, maxTokens: 1024 }, () => {})
    expect(unparsed.unparsedToolSyntax).toBe(true)
    expect(unparsed.text).not.toContain('<|tool_call>')
    expect(fake.agentOptions[0]).toMatchObject({ functions: askTools, maxParallelFunctionCalls: 1, maxTokens: 1024, abortOnNonText: false })
    expect(fake.agentOptions[1]).toMatchObject({ functions: askTools, abortOnNonText: true })
    expect(tokens).toEqual([])
  } finally { await llm.unload() }
})

it('keeps the rendered function history prefix between consecutive tool rounds', () => {
  const wrapper = new GemmaTools()
  const first = { type: 'functionCall' as const, name: 'get_summary', params: { meeting_id: 'one' }, result: 'Source one', startsNewChunk: true }
  const second = { ...first, params: { meeting_id: 'two' }, result: 'Source two' }
  const render = (response: typeof first[]) => wrapper.generateContextState({ chatHistory: [{ type: 'user', text: 'Question' }, { type: 'model', response }], availableFunctions: askTools }).contextText.toString()
  expect(render([first, second]).startsWith(render([first]))).toBe(true)
})


it.each(['gemma4', 'gpt-oss'])('enters constrained search mode without changing the declaration prefix for %s', async architecture => {
  fake.architecture = architecture; fake.agentOptions.length = 0
  const llm = createLlm()
  await llm.load('fixture.gguf', 8192, 8192)
  try {
    const history: AgentRequest['history'] = [{ type: 'user', text: 'Missing detail' }, { type: 'model', response: [] }]
    await llm.agent({ history, tools: askTools, requireSearch: true, maxTokens: 1024 }, () => {})
    const wrapper = fake.agentWrappers.at(-1)!
    const state = wrapper.generateContextState({ chatHistory: history, availableFunctions: askTools })
    expect(state.functionCall).toEqual({ initiallyEngaged: true, disengageInitiallyEngaged: [] })
    expect(Object.keys(fake.agentOptions[0].functions)).toEqual(['search_words', 'search_meaning'])
    const plain = architecture === 'gemma4' ? new GemmaTools() : new HarmonyChatWrapper()
    const normal = plain.generateContextState({ chatHistory: history, availableFunctions: askTools }).contextText.toString()
    expect(state.contextText.toString()).toBe(normal + (architecture === 'gemma4' ? '<|tool_call>call:' : '<|channel|>commentary to=functions.'))
    expect(state.contextText.toString()).toContain('get_transcript')
    const call = { type: 'functionCall' as const, startsNewChunk: true, name: 'search_words', params: { words: 'seats', meeting_ids: null }, result: { sources: [] } }
    const after = plain.generateContextState({ chatHistory: [...history.slice(0, -1), { type: 'model', response: [call] }], availableFunctions: askTools }).contextText.toString()
    expect(after.startsWith(state.contextText.toString())).toBe(true)
  } finally { await llm.unload() }
})


it('cleans agent streams and exposes bounded raw diagnostics only when requested', async () => {
  fake.architecture = 'gemma4'; fake.agentText = '<|channel>thought<tool_call|>'
  const llm = createLlm(); await llm.load('fixture.gguf', 8192, 8192)
  try {
    const history: AgentRequest['history'] = [{ type: 'user', text: 'Question' }, { type: 'model', response: [] }]
    const visible: string[] = []
    const normal = await llm.agent({ history, maxTokens: 1024 }, s => visible.push(s))
    expect(normal.text).toBe(''); expect(normal.controlSyntax).toBe(true)
    expect(normal.diagnostics).toBeUndefined(); expect(visible).toEqual([])
    const traced = await llm.agent({ history, maxTokens: 1024, diagnostics: true }, s => visible.push(s))
    expect(traced.diagnostics).toMatchObject({ rawResponse: fake.agentText, rawStream: fake.agentText, cleanResponse: '', cut: false })
    fake.agentText = 'A'.repeat(5000)
    const bounded = await llm.agent({ history, maxTokens: 1024, diagnostics: true }, () => {})
    expect(bounded.diagnostics?.rawResponse.length).toBe(4096)
    expect(bounded.diagnostics?.cut).toBe(true)
  } finally { await llm.unload() }
})


it('does not publish untagged Gemma draft reasoning before a tool or final answer', async () => {
  fake.architecture = 'gemma4'
  const llm = createLlm(); await llm.load('fixture.gguf', 8192, 8192)
  try {
    const history: AgentRequest['history'] = [{ type: 'user', text: 'Question' }, { type: 'model', response: [] }]
    const visible: string[] = []
    fake.agentText = 'I need to choose a search.<channel|>'
    await llm.agent({ history, tools: askTools, maxTokens: 1024 }, s => visible.push(s))
    expect(visible).toEqual([])
    fake.agentText = 'I checked the search results.<channel|>The answer is supported [1].'
    const result = await llm.agent({ history, diagnostics: true, maxTokens: 1024 }, s => visible.push(s))
    expect(visible).toEqual(['The answer is supported [1].'])
    expect(result.diagnostics?.continuationSuffix).toMatch(/<\|channel>thought\n<channel\|>$/)
    expect(result.diagnostics?.stopTrigger).toBeNull()
  } finally { await llm.unload() }
})


it.each([
  { general: { name: 'Hf', base_model: { count: 1, 0: { name: 'Gemma 4 E4B It' } } }, prime: false },
  { general: { name: 'Gemma 4 E4B It Q3_K_S' }, prime: false },
  { general: { name: 'Gemma 4 26B A4B It' }, prime: true },
  { general: { name: 'google_gemma-4-26B-A4B-it-IQ2_XXS' }, prime: true },
])('selects agent priming from model metadata for $general.name', async ({ general, prime }) => {
  fake.architecture = 'gemma4'; fake.general = general
  const llm = createLlm()
  await llm.load('renamed.gguf', 8192, 8192)
  try {
    const history: AgentRequest['history'] = [{ type: 'user', text: 'Question' }, { type: 'model', response: [] }]
    const old = new GemmaTools().generateContextState({ chatHistory: history, availableFunctions: askTools }).contextText.toString()
    const expected = prime ? old : old.replaceAll('<|channel>thought\n<channel|>', '')
    for (const requireSearch of [false, true]) {
      await llm.agent({ history, tools: askTools, requireSearch, maxTokens: 1024 }, () => {})
      const state = fake.agentWrappers.at(-1)!.generateContextState({ chatHistory: history, availableFunctions: askTools })
      expect(state.contextText.toString()).toBe(expected + (requireSearch ? '<|tool_call>call:' : ''))
      expect(fake.agentOptions.at(-1)).toMatchObject({ abortOnNonText: false, budgets: { thoughtTokens: 0 }, maxParallelFunctionCalls: 1 })
    }
    await llm.agent({ history, maxTokens: 1024 }, () => {})
    expect(fake.agentOptions.at(-1)).toMatchObject({ abortOnNonText: true, budgets: { thoughtTokens: 0 } })
  } finally { await llm.unload() }
})
