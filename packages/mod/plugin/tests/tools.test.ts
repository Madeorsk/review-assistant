import { describe, expect, test } from 'claude-code/testing'
import { callTool, fakeRepo, REVIEW_PATH } from './support.ts'

const TOOL = 'mcp__review-assistant__'

describe('agent tools', () => {
  test('are registered on session start with their schema in front', async ($, on) => {
    const registered: { name: string; isDeferred?: boolean; inputSchema: Record<string, unknown> }[] = []
    on('tool.register', (_, e) => {
      registered.push(e)
      return { value: { tool: TOOL + e.name } }
    })
    on('session.start', (_, e) => ({ cwd: e.cwd }))

    await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

    expect(registered.map(tool => tool.name)).toEqual(expect.arrayContaining(['start_review', 'list_agent_queue', 'propose_fix', 'solve_thread']))
    for (const tool of registered) {
      expect(tool.isDeferred).toBe(false)
      expect(tool.inputSchema).toMatchObject({ type: 'object' })
    }
  })

  test('tell the agent to start a review when the branch has none', async ($, on) => {
    fakeRepo(on)
    const result = await callTool($, 'read_review')
    expect(result).toMatchObject({ result: expect.stringContaining('Run start_review first') })
  })

  test('start a review stored in the repo, through $.fs and $.process', async ($, on) => {
    const files = fakeRepo(on)

    const result = await callTool($, 'start_review')

    expect(result).toMatchObject({ result: expect.stringContaining('"path": "src/a.ts"') })
    expect(JSON.parse(files.get(REVIEW_PATH)!)).toMatchObject({ branch: 'feat/x', base: 'base123', head: 'head456', revision: 1 })
  })

  test('refuse a failing tool call with the error, which the model reads as an error result', async ($, on) => {
    fakeRepo(on)
    await callTool($, 'start_review')

    const result = await callTool($, 'reply_thread', { threadId: 'nope', text: 'hi' })

    expect(result).toMatchObject({ deny: expect.stringContaining('No thread nope') })
  })

  test('leave other tools to the engine', async ($, on) => {
    on('tool.call', () => ({ result: 'engine ran it' }))
    const result = await $.tool.call({ tool: 'Bash', command: 'ls' })
    expect(result).toMatchObject({ result: 'engine ran it' })
  })
})
