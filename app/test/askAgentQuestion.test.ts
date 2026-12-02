import { expect, it, vi } from 'vitest'
import { runAgent, type AgentModel, type AgentRequest } from '../src/main/library/agent'
import type { AgentStep } from '../src/shared/askAgent'
import type { AskTools, ToolResult } from '../src/main/library/agentTools'

const question = 'What happened this week?'
const count = async (texts: string[]) => texts.map(text => Math.ceil(text.length / 4))
const items = Array.from({ length: 6 }, (_, n) => ({ meetingId: `fiction-${n}`, title: `Workshop ${n + 1}`, startedAt: Date.UTC(2026, 10, 24), atMs: null,
  text: `The paper guide was reviewed at workshop ${n + 1}. ` + 'The team compared the draft and collected comments. '.repeat(20) + (n === 5 ? '\nQuestion from the meeting: What is the delivery checklist badge code?' : '') }))
const head: ToolResult = { items, meetings: Array.from({ length: 12 }, (_, n) => ({ id: `fiction-${n}`, title: `Workshop ${n + 1}`, date: new Date(items[0].startedAt).toISOString(), people: [] })), step: { kind: 'found', count: 12 } }
const headSources = (request: AgentRequest) => JSON.parse((request.history.find(h => h.type === 'user') as { text: string }).text.split('<initial_sources>\n')[1].split('\n</initial_sources>')[0]).sources

it('six initial summary rows are a single bounded head start, and the question survives a later search', async () => {
  const requests: AgentRequest[] = [], steps: AgentStep[] = []
  const call = vi.fn(async () => ({ items: [], step: { kind: 'words', query: 'delivery checklist badge code', count: 0 } } as ToolResult))
  const model: AgentModel = { contextSize: 32768, count, turn: async req => {
    requests.push(structuredClone(req))
    if (requests.length === 1) {
      expect(steps.filter(s => s.kind === 'summary')).toHaveLength(6)
      expect(call).not.toHaveBeenCalled()
      expect(headSources(req)).toHaveLength(6)
      return { text: '', history: req.history, calls: [{ name: 'search_words', args: { words: 'delivery checklist badge code' } }], read: 1, written: 1 }
    }
    return { text: 'The paper guide was reviewed. [1]', history: req.history, calls: [], read: 1, written: 1 }
  } }
  const result = await runAgent({ tools: { headStart: () => head, call }, model, question, history: [], now: items[0].startedAt, onStep: step => steps.push(step) })
  for (const req of requests) expect(JSON.stringify(req.history)).toContain(question)
  expect(result.rounds).toBe(1)
  expect((await count([JSON.stringify(headSources(requests[0]))]))[0]).toBeLessThan(3000)
  expect(result.timedOut).toBe(false)
})

it('puts the current question after six summaries and after the tool result without replacing earlier history', async () => {
  let turns = 0, first: string | undefined
  const tools: AskTools = { headStart: () => head, call: async () => ({ items: [], step: { kind: 'words', query: 'paper guide', count: 0 } }) }
  const model: AgentModel = { contextSize: 32768, count, turn: async req => {
    const context = JSON.stringify(req.history)
    // Source questions must not be the last question the model sees.
    expect(context.lastIndexOf(question)).toBeGreaterThan(context.lastIndexOf('</initial_sources>'))
    if (++turns === 1) {
      first = context.slice(0, -3)
      return { text: '', history: req.history, calls: [{ name: 'search_words', args: { words: 'paper guide' } }], read: 1, written: 1 }
    }
    expect(context).toContain(first)
    expect(context.lastIndexOf(question)).toBeGreaterThan(context.lastIndexOf('functionCall'))
    return { text: 'The paper guide was reviewed. [1]', history: req.history, calls: [], read: 1, written: 1 }
  } }
  expect((await runAgent({ tools, model, question, history: [], now: items[0].startedAt })).answer).toContain('paper guide')
})
