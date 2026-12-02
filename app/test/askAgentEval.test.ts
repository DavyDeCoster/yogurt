import { it, expect } from 'vitest'
import { openStore } from '../src/main/store'
import { Library } from '../src/main/library/store'
import { createLlm } from '../src/engine/llm'
import { createEmbedder } from '../src/main/library/embedder'
import { createIndexer } from '../src/main/library/indexer'
import { createQueue } from '../src/main/notes/queue'
import { hookConversations } from '../src/main/library/conversations'
import type { AgentReadTrace, AgentResponse } from '../src/main/library/agent'
import { createAskTools } from '../src/main/library/agentTools'
import { citedIn } from '../src/shared/citations'
import { cases, now, seed, toolUsePass, ownershipPass } from './fixtures/askAgent'
import type { ContextChip } from '../src/shared/askContext'
import type { Llm } from '../src/main/notes/enhance'

// Opt-in only. This runner creates an in-memory fixture and never discovers an installed model or app profile.
it.skipIf(process.env.YOGURT_ASK_EVAL !== '1' || !process.env.YOGURT_ASK_MODEL)('compares agent and one-shot answers on fictional meetings', async () => {
  const engine = createLlm(), store = openStore(':memory:')
  const ids = seed(store), library = new Library(store.db), queue = createQueue({ recording: () => false, smallMac: false })
  const embedder = createEmbedder({ engine, modelPath: () => process.env.YOGURT_ASK_EMBED_MODEL, id: 'eval', dims: 768 })
  const indexer = createIndexer({ store, library, embedder, queue })
  const toolFailures: number[] = [], executionFailures: number[] = [], ownershipFailures: number[] = []
  const totals = { agent: { exact: 0, facts: 0, requiredToolCases: 0, requiredToolPasses: 0, rounds: 0, seconds: 0, read: 0, written: 0 }, 'one-shot': { exact: 0, facts: 0, requiredToolCases: 0, requiredToolPasses: 0, rounds: 0, seconds: 0, read: 0, written: 0 } }
  try {
    const loaded = await engine.load(process.env.YOGURT_ASK_MODEL!, 32768, 8192)
    await indexer.schedule()
    console.log(JSON.stringify({ fixture: '40 questions over 14 fictional meetings', meaningSearch: !!process.env.YOGURT_ASK_EMBED_MODEL, contextSize: loaded.contextSize, cache: 'One loaded model reused across questions. Load and indexing time excluded.' }))
    for (const [index, question] of cases.entries()) for (const mode of ['agent', 'one-shot'] as const) {
      let read = 0, written = 0, rounds = 0
      const reads: AgentReadTrace[] = []
      const toolTurns: Array<{ enabled: boolean; requiredSearch: boolean; stopReason?: string; calls: Array<{ name: string; args: unknown }>; unparsedToolSyntax: boolean; controlSyntax?: boolean; diagnostics?: AgentResponse['diagnostics'] }> = []
      const llm: Llm = {
        contextSize: loaded.contextSize, count: async texts => engine.count(texts),
        agent: async (request, token, signal) => {
          const got = await engine.agent({ ...request, diagnostics: true }, token, signal)
          toolTurns.push({ enabled: !!request.tools, requiredSearch: !!request.requireSearch, stopReason: got.stopReason, calls: got.calls.map(({ name, args }) => ({ name, args })), unparsedToolSyntax: !!got.unparsedToolSyntax, controlSyntax: got.controlSyntax, diagnostics: got.diagnostics })
          read += got.read; written += got.written; if (got.calls.length) rounds++
          return got
        },
        chat: async (prompt, token, options) => engine.chat({ messages: [...(options?.before ?? []).map((content, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, content })), { role: 'user', content: prompt }], thoughtBudget: 0, maxTokens: options?.maxTokens }, token, undefined, timing => {
          const counts = timing.match(/read ([\d,]+) tok.*wrote ([\d,]+) tok/)
          if (counts) { read += Number(counts[1].replaceAll(',', '')); written += Number(counts[2].replaceAll(',', '')) }
        }),
      }
      const conversations = hookConversations({ store, library, indexer, embedder, queue, model: { llm: async () => llm }, send: () => {}, sendList: () => {}, waitsForMeeting: () => false, waitsForModel: () => false, onAgentRead: trace => { reads.push(trace); if (trace.origin === 'follow-up') rounds++ }, betaEnabled: () => true, agentEnabled: () => mode === 'agent', now: () => now })
      const chips: ContextChip[] = (question.scope ?? []).map(id => ({ kind: id === 'customers' || id === 'product' ? 'folder' : 'meeting', id: ids[id] }))
      const head = createAskTools({ store, library, indexer, embedder }, { now, scope: library.scope(chips) }).headStart(question.question, question.follow?.map(key => ids[key]), question.history?.at(-1)?.question)
      const headText = head.items.map(item => item.text).join(' ').toLowerCase()
      const factsMissingFromHead = question.facts.filter(f => !headText.includes(f.toLowerCase()))
      const id = library.current(chips, true)
      // Both paths receive identical prior turns and cited meetings.
      for (const h of question.history ?? []) {
        const turn = library.addTurn(id, h.question, now)
        library.setTurn(turn, h.answer, false, (question.follow ?? []).map((key, n) => ({ n: n + 1, meetingId: ids[key], title: store.meeting(ids[key])!.title, startedAt: store.meeting(ids[key])!.startedAt, atMs: null })))
      }
      const start = performance.now()
      await conversations.ask(id, question.question).done
      const turn = conversations.view(id)!.turns.at(-1)!
      const seconds = (performance.now() - start) / 1000
      const cited = new Set(citedIn(turn.answer))
      const actual = [...new Set(turn.sources.filter(s => cited.has(s.n)).map(s => Object.keys(ids).find(key => ids[key] === s.meetingId)!))].sort()
      const expected = [...question.expected].sort(), exact = JSON.stringify(actual) === JSON.stringify(expected)
      const facts = question.facts.map(fact => ({ fact, present: turn.answer.toLowerCase().includes(fact.toLowerCase()) }))
      const allFacts = facts.every(f => f.present)
      const toolUsePassed = toolUsePass(question, rounds) && !toolTurns.some(t => t.unparsedToolSyntax)
      const ownershipPassed = ownershipPass(question, turn.answer)
      if (mode === 'agent' && !ownershipPassed) ownershipFailures.push(index + 1)
      const executionPassed = toolUsePass(question, reads.filter(r => r.status === 'executed').length) && turn.status === 'done'
      if (mode === 'agent' && !executionPassed) executionFailures.push(index + 1)
      if (mode === 'agent' && !toolUsePassed) toolFailures.push(index + 1)
      console.log(JSON.stringify({ item: index + 1, mode, question: question.question, expected, cited: actual, rightMeetings: exact, facts, toolUse: question.toolUse, toolUsePassed, factsMissingFromHead, headMeetingIds: head.items.map(i => Object.keys(ids).find(key => ids[key] === i.meetingId)), toolTurns, reads, executionPassed, ownershipPassed, rounds, seconds: +seconds.toFixed(2), read, written, status: turn.status, answer: turn.answer }))
      const total = totals[mode]; total.requiredToolCases += Number(question.toolUse === 'required'); total.requiredToolPasses += Number(question.toolUse === 'required' && toolUsePassed); total.exact += Number(exact); total.facts += Number(allFacts); total.rounds += rounds; total.seconds += seconds; total.read += read; total.written += written
      conversations.remove(id)
    }
    console.log('TOTAL ' + JSON.stringify(totals))
    // A passing unit suite is not the quality gate; all expected citations and facts must pass here.
    expect.soft(ownershipFailures, 'User actions keep their stated owner').toEqual([])
    expect.soft(executionFailures, 'Required reads executed and answers completed').toEqual([])
    expect.soft(toolFailures, 'Questions violating tool-use requirements or leaking unparsed tool calls').toEqual([])
    expect.soft(totals.agent.exact, 'Agent questions citing exactly the expected meetings').toBe(cases.length)
    expect.soft(totals.agent.facts, 'Agent questions containing every expected fact phrase').toBe(cases.length)
  } finally { await engine.unloadEmbed(); await engine.unload(); store.close() }
}, 7200000)
