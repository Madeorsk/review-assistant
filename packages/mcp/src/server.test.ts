import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createAgentTools } from '@review-assistant/core'
import { createGitRepo } from '@review-assistant/core/testing'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createMcpServer } from './server.ts'
import { createNodeService } from './services.ts'

const connect = async (cwd: string) => {
  const server = createMcpServer(createAgentTools(createNodeService(cwd)))
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(clientSide)
  return client
}

const branchRepo = () => {
  const repo = createGitRepo()
  repo.commit({ 'a.ts': 'one\n' })
  repo.git('switch', '-q', '-c', 'feat/x')
  repo.commit({ 'a.ts': 'two\n' })
  return repo
}

const textOf = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as { text: string }[])[0].text

describe('MCP server', () => {
  it('lists every agent tool with an object schema', async () => {
    const client = await connect(branchRepo().dir)
    const { tools } = await client.listTools()
    expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['start_review', 'list_agent_queue', 'propose_fix']))
    for (const tool of tools) expect(tool.inputSchema.type).toBe('object')
  })

  it('starts a review stored at the repo root, even from a subdirectory', async () => {
    const repo = branchRepo()
    mkdirSync(join(repo.dir, 'sub'))
    repo.commit({ 'sub/b.ts': 'x\n' })
    const client = await connect(join(repo.dir, 'sub'))

    const result = await client.callTool({ name: 'start_review', arguments: {} })

    expect(result.isError).toBe(false)
    expect(JSON.parse(textOf(result)).review.branch).toBe('feat/x')
    expect(existsSync(join(repo.dir, '.claude/code-review/feat/x.json'))).toBe(true)
  })

  it('reports a failing tool as an error result', async () => {
    const client = await connect(branchRepo().dir)
    await client.callTool({ name: 'start_review', arguments: {} })

    const result = await client.callTool({ name: 'reply_thread', arguments: { threadId: 'nope', text: 'hi' } })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('No thread nope')
  })

  it('reports an unknown tool as an error result', async () => {
    const client = await connect(branchRepo().dir)
    const result = await client.callTool({ name: 'nope', arguments: {} })
    expect(result.isError).toBe(true)
  })
})
