import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createAgentTools, createGitReader, WEB_INFO_PATH } from '@review-assistant/core'
import { startHttpServer } from './http.ts'
import { nodeProcess, nodeStorage } from './node-adapters.ts'
import { createMcpServer, webUiTool } from './server.ts'
import { createNodeService } from './services.ts'

const DEFAULT_PORT = 7357

const service = createNodeService(process.cwd())
const web = await startHttpServer(service, {
  port: Number(process.env.REVIEW_ASSISTANT_PORT) || DEFAULT_PORT,
  webRoot: fileURLToPath(new URL('./web/', import.meta.url)),
})

const root = await createGitReader(nodeProcess(process.cwd()))
  .repoRoot()
  .catch(() => undefined)
if (root) {
  const infoPath = join(root, WEB_INFO_PATH)
  await nodeStorage().write(infoPath, JSON.stringify({ url: web.url, pid: process.pid }))
  process.on('exit', () => {
    try {
      unlinkSync(infoPath)
    } catch {}
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0))
}

const server = createMcpServer([...createAgentTools(service), webUiTool(web.url)], {
  instructions: `The review web UI runs at ${web.url}. Give this URL to the user when they ask to open the review in a browser.`,
})
await server.connect(new StdioServerTransport())
