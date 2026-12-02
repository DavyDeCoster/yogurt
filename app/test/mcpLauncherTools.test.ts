import { expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setup } from './mcpRig'

/**
 * The yogurt-mcp npm package (integrations/mcp) answers a computer without Yogurt with the same words and tool
 * list as the app. Its copy is written from here, and this fails when the app's tools change without it:
 * npm run tools, in integrations/mcp
 */
it("the npm launcher's copy of the tool list is the app's", async () => {
  const said = async (platform: string) => {
    const { mcp } = setup({ platform })
    const ask = async (method: string, params: object = {}) => (await mcp.handle({ jsonrpc: '2.0', id: 1, method, params }) as { result: Record<string, unknown> }).result
    const { instructions, protocolVersion } = await ask('initialize')
    // the versions the app speaks: it says back the ones it knows, and its newest for any other
    const older = []
    for (const v of ['2025-03-26', '2024-11-05']) if ((await ask('initialize', { protocolVersion: v })).protocolVersion === v) older.push(v)
    return { protocolVersions: [protocolVersion, ...older], instructions, tools: (await ask('tools/list')).tools }
  }
  // one copy, in the words for any computer: it is only read where Yogurt isn't installed, so no tool ever runs
  const copy = await said('linux')
  const file = join(__dirname, '../../integrations/mcp/tools.json')
  if (process.env.WRITE_MCP_TOOLS === '1') writeFileSync(file, JSON.stringify(copy, null, 2) + '\n')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(copy)
})
