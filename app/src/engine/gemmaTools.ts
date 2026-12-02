import { Gemma4ChatWrapper, LlamaText, SpecialTokensText, type ChatModelFunctions, type GbnfJsonSchema, type GgufMetadataGeneral, type ChatWrapperGenerateContextStateOptions, type ChatModelResponse } from 'node-llama-cpp'

const token = (text: string) => new SpecialTokensText(text)
const emptyThought = LlamaText(token('<|channel>'), 'thought\n', token('<channel|>'))
const primed = (response: ChatModelResponse['response']): ChatModelResponse['response'] => [
  { type: 'segment', segmentType: 'thought', text: '', ended: true, raw: emptyThought.toJSON() }, ...response,
]

/** Values stay ordinary text; only the delimiters can become control tokens. */
function value(v: unknown): ReturnType<typeof LlamaText> {
  if (typeof v === 'string') return LlamaText(token('<|"|>'), v, token('<|"|>'))
  if (Array.isArray(v)) return LlamaText('[', LlamaText.joinValues(',', v.map(value)), ']')
  if (v !== null && typeof v === 'object') return LlamaText('{', LlamaText.joinValues(',', Object.entries(v).map(([k, v]) => LlamaText(k, ':', value(v)))), '}')
  return LlamaText(JSON.stringify(v ?? null))
}

/** The small schema subset used by Ask, expressed in Gemma's declaration format. */
function declaration(schema: GbnfJsonSchema): object {
  if ('oneOf' in schema) {
    const nonNull = schema.oneOf.filter(s => !('type' in s && s.type === 'null'))
    if (schema.oneOf.length !== 2 || nonNull.length !== 1) throw new Error('Unsupported tool schema union')
    return { ...declaration(nonNull[0]), nullable: true }
  }
  if (!('type' in schema) || typeof schema.type !== 'string') throw new Error('Unsupported tool schema')
  return {
    ...('description' in schema && schema.description ? { description: schema.description } : {}),
    ...('properties' in schema ? { properties: Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, s]) => [k, declaration(s)])), required: Object.keys(schema.properties ?? {}) } : {}),
    ...('items' in schema && schema.items ? { items: declaration(schema.items) } : {}),
    type: schema.type.toUpperCase(),
  }
}

/** Compatibility with node-llama-cpp 3.22.1; keep the ordinary one-shot wrapper unchanged. */
export class GemmaTools extends Gemma4ChatWrapper {
  override readonly settings = {
    ...new Gemma4ChatWrapper().settings,
    functions: {
      call: {
        optionalPrefixSpace: false,
        prefix: LlamaText(token('<|tool_call>'), 'call:'),
        // The library's JSON grammar supplies the braces; adding them here produces {{...}}.
        paramsPrefix: '', suffix: LlamaText(token('<tool_call|>')),
      },
      result: {
        prefix: LlamaText(token('<|tool_response>'), 'response:{{functionName}}'),
        suffix: LlamaText(token('<tool_response|>')),
      },
    },
  }

  private readonly primeThought: boolean

  constructor(general: Pick<GgufMetadataGeneral, 'name' | 'basename' | 'repo_url' | 'base_model'> = {}) {
    super({ reasoning: false, keepOnlyLastThought: false })
    const identities = [general.name, general.basename, general.repo_url,
      ...Object.values(general.base_model ?? {}).flatMap(base => typeof base === 'object' ? [base.name, base.repo_url] : [])]
    // E4B quantizations identify their base model even when the display name is generic.
    this.primeThought = !identities.some(name => name && /(?:^|[ /_-])gemma[ _-]*4[ _-]*e4b(?=$|[ _-])/i.test(name))
  }

  // Larger Gemma models can start thinking even when disabled. Keep a completed native channel at each continuation.
  override generateContextState(options: ChatWrapperGenerateContextStateOptions) {
    return super.generateContextState(this.primeThought ? { ...options, chatHistory: options.chatHistory.map(item => item.type === 'model' ? { ...item, response: primed(item.response) } : item) } : options)
  }

  override generateModelResponseText(response: ChatModelResponse['response'], useRawValues = true) {
    return super.generateModelResponseText(this.primeThought ? primed(response) : response, useRawValues)
  }

  override generateAvailableFunctionsSystemText(functions: ChatModelFunctions, { documentParams = true }: { documentParams?: boolean }) {
    return LlamaText([
      // shortcut: 3.22.1 constrains arguments as JSON, use native arguments when its grammar supports Gemma strings.
      '\nCall the declared functions using JSON arguments with double-quoted keys and strings. Use null for unused filters.\n',
      ...Object.entries(functions).map(([name, f]) => LlamaText(token('<|tool>'), 'declaration:', name,
        value({ description: f.description ?? '', ...(documentParams && f.params ? { parameters: declaration(f.params) } : {}) }), token('<tool|>'))),
    ])
  }

  override generateFunctionCallResult(name: string, _params: unknown, result: unknown) {
    return LlamaText(token('<|tool_response>'), 'response:', name,
      value(result !== null && typeof result === 'object' && !Array.isArray(result) ? result : { value: result }), token('<tool_response|>'), this.primeThought ? emptyThought : '')
  }
}
