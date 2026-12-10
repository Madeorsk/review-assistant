import { spawn } from 'node:child_process'
import { access, constants, readFile } from 'node:fs/promises'
import type { Server } from 'node:http'
import { delimiter, join } from 'node:path'
import { WebSocketServer } from 'ws'
import { DEFAULT_HOST, isAllowedHost } from './host.ts'

const MIN_TYPESCRIPT_MAJOR = 7
const HEADER_END = '\r\n\r\n'

/**
 * Command running the reviewed repo's own TypeScript language server, `tsc --lsp --stdio` from TypeScript 7 or later
 * installed in `root/node_modules`. `undefined` when the repo has none.
 */
export const findTypeScriptServer = async (root: string) => {
  const packageDir = join(root, 'node_modules', 'typescript')
  const manifest = await readFile(join(packageDir, 'package.json'), 'utf8').catch(() => undefined)
  if (!manifest) return undefined
  const major = Number(String(JSON.parse(manifest).version).split('.')[0])
  if (!(major >= MIN_TYPESCRIPT_MAJOR)) return undefined
  return [process.execPath, join(packageDir, 'bin', 'tsc'), '--lsp', '--stdio']
}

/**
 * Command running Intelephense, `intelephense --stdio`, from the reviewed repo's `node_modules/.bin`, else from a directory of `searchPath`.
 * `undefined` when neither has it.
 */
export const findPhpServer = async (root: string, searchPath = process.env.PATH ?? '') => {
  for (const dir of [join(root, 'node_modules', '.bin'), ...searchPath.split(delimiter).filter(Boolean)]) {
    const executable = join(dir, 'intelephense')
    if (await access(executable, constants.X_OK).then(() => true, () => false)) return [executable, '--stdio']
  }
  return undefined
}

/** Commands of the language servers found for the repo at `root`, by language: `typescript`, `php`. */
export const findLanguageServers = async (root: string) => {
  const [typescript, php] = await Promise.all([findTypeScriptServer(root), findPhpServer(root)])
  const servers: Record<string, string[]> = {}
  if (typescript) servers.typescript = typescript
  if (php) servers.php = php
  return servers
}

/**
 * Splits a stream of `Content-Length` framed messages into message bodies.
 * Call `push` with each chunk read; `onMessage` runs once per complete body, in order.
 */
export const createFrameReader = (onMessage: (body: string) => void) => {
  let buffer = Buffer.alloc(0)
  return {
    push: (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        const headerEnd = buffer.indexOf(HEADER_END)
        if (headerEnd < 0) return
        const length = Number(/content-length: *(\d+)/i.exec(buffer.subarray(0, headerEnd).toString('ascii'))?.[1])
        const start = headerEnd + HEADER_END.length
        if (!Number.isInteger(length)) {
          buffer = buffer.subarray(start)
          continue
        }
        if (buffer.length < start + length) return
        onMessage(buffer.subarray(start, start + length).toString('utf8'))
        buffer = buffer.subarray(start + length)
      }
    },
  }
}

/** A message body framed with its `Content-Length` header, as language servers read them. */
export const frame = (body: string) => `Content-Length: ${Buffer.byteLength(body)}${HEADER_END}${body}`

/**
 * Serves WebSocket `/lsp/<language>` on `server`: each connection gets its own process of the language server `servers[language]`,
 * started in `cwd`, killed when the socket closes, and closing the socket when it exits.
 * Each WebSocket message is one JSON-RPC message body, both ways.
 * Upgrades whose `Host` header is not localhost, an IP address or `host` are refused with 403, and with 404 for a language with no server.
 */
export const attachLspRelay = (server: Server, options: { cwd: string; servers: Record<string, string[]>; host?: string }) => {
  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
    const language = /^\/lsp\/([a-z]+)$/.exec(new URL(request.url ?? '/', 'http://localhost').pathname)?.[1]
    if (!language) return refuse('404 Not Found')
    if (!isAllowedHost(request, options.host ?? DEFAULT_HOST)) return refuse('403 Forbidden')
    const command = Object.hasOwn(options.servers, language) ? options.servers[language] : undefined
    if (!command) return refuse('404 Not Found')
    sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws, command))
  })

  sockets.on('connection', (ws, command: string[]) => {
    const [executable, ...args] = command
    const child = spawn(executable, args, { cwd: options.cwd, stdio: ['pipe', 'pipe', 'ignore'] })
    const reader = createFrameReader(body => ws.send(body))
    child.stdout.on('data', reader.push)
    child.stdin.on('error', () => ws.close())
    child.on('error', () => ws.close())
    child.on('exit', () => ws.close())
    ws.on('message', data => child.stdin.write(frame(data.toString())))
    ws.on('close', () => child.kill())
  })

  return {
    close: () => {
      for (const client of sockets.clients) client.terminate()
      sockets.close()
    },
  }
}
