import { fileURLToPath } from 'node:url'
import { startHttpServer } from './http.ts'
import { createNodeService } from './services.ts'

const DEFAULT_PORT = 7357

const web = await startHttpServer(createNodeService(process.cwd()), {
  port: Number(process.env.REVIEW_ASSISTANT_PORT) || DEFAULT_PORT,
  webRoot: fileURLToPath(new URL('./web/', import.meta.url)),
})
process.stdout.write(`${web.url}\n`)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void web.close().then(() => process.exit(0)))
