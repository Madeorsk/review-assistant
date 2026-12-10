import { fileURLToPath } from 'node:url'
import { createGitReader } from '@review-assistant/core'
import { startHttpServer } from './http.ts'
import { findTypeScriptServer } from './lsp.ts'
import { nodeProcess } from './node-adapters.ts'
import { createNodeService } from './services.ts'

const DEFAULT_PORT = 7357

const root = await createGitReader(nodeProcess(process.cwd())).repoRoot()
const web = await startHttpServer(createNodeService(process.cwd()), {
  port: Number(process.env.REVIEW_ASSISTANT_PORT) || DEFAULT_PORT,
  host: process.env.REVIEW_ASSISTANT_HOST || undefined,
  webRoot: fileURLToPath(new URL('./web/', import.meta.url)),
  lsp: { cwd: root, command: await findTypeScriptServer(root) },
  editor: process.env.REVIEW_ASSISTANT_EDITOR || undefined,
})
process.stdout.write(`${web.url}\n`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void web.close().then(() => process.exit(0)))
