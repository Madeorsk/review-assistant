import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { createGitRepo } from '@review-assistant/core/testing'
import { startHttpServer } from './http.ts'
import { createFrameReader, findPhpServer, findTypeScriptServer, frame } from './lsp.ts'
import { createNodeService } from './services.ts'

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map(close => close()))
})

const tempDir = () => mkdtempSync(join(tmpdir(), 'review-lsp-'))

/** A fake language server echoing each framed message back, and writing `marker` when terminated. */
const echoServer = (marker: string) => {
  const script = join(tempDir(), 'echo.mjs')
  writeFileSync(
    script,
    [
      "import { writeFileSync } from 'node:fs'",
      `process.on('SIGTERM', () => { writeFileSync(${JSON.stringify(marker)}, 'killed'); process.exit(0) })`,
      'process.stdin.on("data", chunk => process.stdout.write(chunk))',
    ].join('\n'),
  )
  return [process.execPath, script]
}

const serve = async (servers: Record<string, string[]>) => {
  const repo = createGitRepo()
  repo.commit({ 'a.ts': 'one\n' })
  const web = await startHttpServer(createNodeService(repo.dir), { port: 0, lsp: { cwd: repo.dir, servers } })
  closers.push(web.close)
  return new URL(web.url)
}

const connect = (url: URL, language: string, headers?: Record<string, string>) =>
  new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(`ws://${url.host}/lsp/${language}`, { headers })
    socket.once('open', () => resolve(socket))
    socket.once('unexpected-response', (_request, response) => reject(new Error(`status ${response.statusCode}`)))
    socket.once('error', reject)
  })

const nextMessage = (socket: WebSocket) => new Promise<string>(resolve => socket.once('message', data => resolve(data.toString())))

/** The first message answering the request `id`, skipping notifications. */
const responseTo = (socket: WebSocket, id: number) =>
  new Promise<{ id: number; result: unknown }>(resolve => {
    const onMessage = (data: unknown) => {
      const message = JSON.parse(String(data))
      if (message.id !== id) return
      socket.off('message', onMessage)
      resolve(message)
    }
    socket.on('message', onMessage)
  })

describe('language server relay', () => {
  it('relays each message both ways, framed for the language server', async () => {
    const url = await serve({ php: echoServer(join(tempDir(), 'marker')) })
    const socket = await connect(url, 'php')
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { note: 'héllo' } })
    const reply = nextMessage(socket)
    socket.send(body)
    expect(await reply).toBe(body)
    socket.close()
  })

  it('kills the language server when the socket closes', async () => {
    const marker = join(tempDir(), 'marker')
    const url = await serve({ php: echoServer(marker) })
    const socket = await connect(url, 'php')
    const reply = nextMessage(socket)
    socket.send('{}')
    await reply
    socket.close()
    await vi.waitFor(() => expect(existsSync(marker)).toBe(true), { timeout: 3000 })
  })

  it('refuses the upgrade from a foreign host', async () => {
    const url = await serve({ php: echoServer(join(tempDir(), 'marker')) })
    await expect(connect(url, 'php', { host: 'evil.example' })).rejects.toThrow('status 403')
  })

  it('refuses the upgrade for a language the repo has no language server for', async () => {
    const url = await serve({ php: echoServer(join(tempDir(), 'marker')) })
    await expect(connect(url, 'typescript')).rejects.toThrow('status 404')
    await expect(connect(url, 'constructor')).rejects.toThrow('status 404')
  })

  it('tells the web UI which languages it can navigate', async () => {
    const url = await serve({ php: echoServer(join(tempDir(), 'marker')) })
    expect(await (await fetch(new URL('/api/workspace', url))).json()).toMatchObject({ navigation: ['php'] })
  })

  it("answers initialize through the repo's own TypeScript", async () => {
    const root = resolve(import.meta.dirname, '../../..')
    const url = await serve({ typescript: (await findTypeScriptServer(root))! })
    const socket = await connect(url, 'typescript')
    const reply = responseTo(socket, 1)
    socket.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null, rootUri: `file://${root}`, capabilities: {} } }))
    expect(await reply).toMatchObject({ id: 1, result: { capabilities: expect.objectContaining({ definitionProvider: expect.anything() }) } })
    socket.close()
  }, 20000)
})

describe('findTypeScriptServer', () => {
  const withTypeScript = (version: string) => {
    const root = tempDir()
    mkdirSync(join(root, 'node_modules', 'typescript'), { recursive: true })
    writeFileSync(join(root, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ version }))
    return root
  }

  it('runs tsc --lsp --stdio from TypeScript 7 or later', async () => {
    const root = withTypeScript('7.0.2')
    expect(await findTypeScriptServer(root)).toEqual([process.execPath, join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--lsp', '--stdio'])
  })

  it('finds nothing for an older TypeScript, or none', async () => {
    expect(await findTypeScriptServer(withTypeScript('5.9.3'))).toBeUndefined()
    expect(await findTypeScriptServer(tempDir())).toBeUndefined()
  })
})

/** A directory holding an executable `intelephense`. */
const withIntelephense = (dir = tempDir()) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'intelephense'), '#!/bin/sh\n')
  chmodSync(join(dir, 'intelephense'), 0o755)
  return dir
}

describe('findPhpServer', () => {
  it("runs intelephense --stdio from the repo's node_modules first", async () => {
    const root = tempDir()
    withIntelephense(join(root, 'node_modules', '.bin'))
    expect(await findPhpServer(root, withIntelephense())).toEqual([join(root, 'node_modules', '.bin', 'intelephense'), '--stdio'])
  })

  it('else runs the one found on the search path', async () => {
    const dir = withIntelephense()
    expect(await findPhpServer(tempDir(), `${tempDir()}:${dir}`)).toEqual([join(dir, 'intelephense'), '--stdio'])
  })

  it('finds nothing when neither has it', async () => {
    expect(await findPhpServer(tempDir(), tempDir())).toBeUndefined()
  })
})

describe('frames', () => {
  it('reads messages split across chunks and several in one chunk, counting bytes', () => {
    const bodies: string[] = []
    const reader = createFrameReader(body => bodies.push(body))
    const stream = Buffer.from(frame('{"a":"é"}') + frame('{"b":2}') + frame('{"c":3}'))
    reader.push(stream.subarray(0, 7))
    reader.push(stream.subarray(7, 30))
    reader.push(stream.subarray(30))
    expect(bodies).toEqual(['{"a":"é"}', '{"b":2}', '{"c":3}'])
  })
})
