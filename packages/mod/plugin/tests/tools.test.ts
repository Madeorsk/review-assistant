import { describe, expect, test } from 'claude-code/testing'
import { callTool, fakeRepo, REVIEW_PATH, startSession } from './support.ts'

describe('agent tools', () => {
  test('are registered on session start with their schema in front', async ($, on) => {
    const { tools } = await startSession($, on)
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['start_review', 'list_agent_queue', 'propose_fix', 'solve_thread']))
    for (const tool of tools) {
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
