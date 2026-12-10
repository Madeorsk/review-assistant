import { spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import { AnchorSchema, ReviewNotFoundError, type ReviewService } from '@review-assistant/core'
import { DEFAULT_HOST, isAllowedHost, urlHost } from './host.ts'
import { attachLspRelay } from './lsp.ts'

const CHANGE_POLL_MS = 1000
const MAX_BODY_BYTES = 1024 * 1024

/** Image files the web UI may show from the repo, by extension. */
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const CommentBody = z.object({ anchor: AnchorSchema, kind: z.enum(['live', 'batched']), applyNow: z.boolean().optional(), text: z.string().min(1) })
const TextBody = z.object({ text: z.string().min(1) })
const OptionalTextBody = z.object({ text: z.string().min(1).optional() })
const ApplyNowBody = z.object({ applyNow: z.boolean() })
const OpenBody = z.object({ file: z.string().min(1), line: z.int().min(1) })
/** A whole point, or with `item` one of its items. */
const ReviewedBody = z.object({ id: z.string().min(1), reviewed: z.boolean(), item: z.int().min(0).optional() })
const VerdictBody = z.object({ verdict: z.enum(['none', 'ok']) })
const ChallengeBody = z.object({ kind: z.enum(['live', 'batched']), applyNow: z.boolean().optional(), text: z.string().min(1) })

const readJson = async (request: IncomingMessage) => {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Body too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'Body is not valid JSON')
  }
}

const parse = <Schema extends z.ZodType>(schema: Schema, value: unknown): z.infer<Schema> => {
  const result = schema.safeParse(value)
  if (!result.success) throw new HttpError(400, z.prettifyError(result.error))
  return result.data
}

/** True for a path inside the repo, relative to its root. */
const isRepoPath = (path: string) => !isAbsolute(path) && !path.includes('\0') && !normalize(path).startsWith('..')

const isJson = (request: IncomingMessage) => request.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json'

const send = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

/**
 * HTTP handler for the web UI: a JSON API over the review service, a server-sent event stream
 * emitting `change` whenever the review file changes or HEAD moves, and `activity` with the agent's current activity (or `null`)
 * on connection and whenever it changes, and the built web UI from `webRoot`.
 *
 * Routes: `GET /api/review` (its `head` is the current HEAD, matching the diff), `GET /api/file?path=[&at=base]`, `GET /api/image?path=` (from the working tree), `GET /api/events`, `POST /api/threads`,
 * `GET /api/workspace`, `POST /api/open`, `POST /api/threads/:id/{reply,validate,apply-now,solve}`, `POST /api/reviewed`, `POST /api/tests/:id/{verdict,challenge}`, `POST /api/batches`.
 * Call `close()` to stop the change polling.
 */
/** What the web UI can do beyond the review: navigate code through a language server, open files in the user's editor. */
export type WorkspaceOptions = {
  /** Absolute path of the repo root. */
  root: string
  /** Languages with a language server for code navigation, e.g. `['typescript', 'php']`. */
  navigation: string[]
  /** Editor command, `{file}` and `{line}` replaced in each space-separated argument. No quoting. */
  editor?: string
}

/** Argv running `template` on an absolute file path and a line. */
export const editorCommand = (template: string, file: string, line: number) =>
  template
    .trim()
    .split(/\s+/)
    .map(arg => arg.replaceAll('{file}', file).replaceAll('{line}', String(line)))

/** Answers the API and web UI requests. `host` is the one name besides localhost and IP addresses that the `Host` header may hold. */
export const createHttpHandler = (service: ReviewService, options: { webRoot?: string; workspace?: WorkspaceOptions; host?: string } = {}) => {
  const listeners = new Set<ServerResponse>()
  let lastChange: string | undefined
  let lastActivity: number | undefined
  const sendActivity = async (targets: Iterable<ServerResponse>) => {
    const activity = (await service.activity.read().catch(() => undefined)) ?? null
    for (const target of targets) target.write(`event: activity\ndata: ${JSON.stringify(activity)}\n\n`)
  }
  const timer = setInterval(async () => {
    if (!listeners.size) return
    const [changedAt, head, activityAt] = await Promise.all([
      service.changedAt().catch(() => undefined),
      service.headCommit().catch(() => undefined),
      service.activity.changedAt().catch(() => undefined),
    ])
    if (activityAt !== lastActivity) {
      lastActivity = activityAt
      await sendActivity(listeners)
    }
    const changed = `${changedAt}:${head}`
    if (changed === lastChange) return
    lastChange = changed
    for (const listener of listeners) listener.write('event: change\ndata: {}\n\n')
  }, CHANGE_POLL_MS)

  const api = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const route = `${request.method} ${url.pathname}`
    const thread = url.pathname.match(/^\/api\/threads\/([^/]+)\/(reply|validate|apply-now|solve)$/)
    const test = url.pathname.match(/^\/api\/tests\/([^/]+)\/(verdict|challenge)$/)

    if (route === 'GET /api/review') {
      const review = await service.read()
      if (!review) throw new HttpError(404, 'No review for this branch. Run /code-review-start in Claude Code.')
      const [files, head] = await Promise.all([service.readDiff(), service.headCommit()])
      return send(response, 200, { review: { ...review, head }, files })
    }
    if (route === 'GET /api/file') {
      const path = url.searchParams.get('path')
      if (!path) throw new HttpError(400, 'Missing path')
      if (!isRepoPath(path)) throw new HttpError(400, 'Path must be relative to the repo root')
      const atBase = url.searchParams.get('at') === 'base'
      const text = await (atBase ? service.readFileAtBase(path) : service.readFileAtHead(path)).catch(error =>
        Promise.reject(error instanceof ReviewNotFoundError ? error : new HttpError(404, `No file ${path} at ${atBase ? 'the review base' : 'HEAD'}`)),
      )
      return send(response, 200, { text })
    }
    if (route === 'GET /api/image') {
      const path = url.searchParams.get('path')
      if (!path) throw new HttpError(400, 'Missing path')
      if (!isRepoPath(path)) throw new HttpError(400, 'Path must be relative to the repo root')
      const type = IMAGE_TYPES[extname(path).toLowerCase()]
      if (!type) throw new HttpError(415, 'Not an image: png, jpg, gif, webp or svg')
      const root = options.workspace?.root
      const found = root && (await stat(join(root, path)).catch(() => undefined))
      if (!root || !found || !found.isFile()) throw new HttpError(404, `No image ${path}`)
      response.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" })
      createReadStream(join(root, path)).pipe(response)
      return
    }
    if (route === 'GET /api/workspace') {
      const workspace = options.workspace
      return send(response, 200, { root: workspace?.root ?? null, navigation: workspace?.navigation ?? [], openInEditor: !!workspace?.editor })
    }
    if (route === 'POST /api/open') {
      const { file, line } = parse(OpenBody, await readJson(request))
      if (!options.workspace?.editor) throw new HttpError(404, 'No editor configured: set REVIEW_ASSISTANT_EDITOR')
      if (!isRepoPath(file)) throw new HttpError(400, 'Path must be relative to the repo root')
      const [command, ...args] = editorCommand(options.workspace.editor, join(options.workspace.root, file), line)
      spawn(command, args, { cwd: options.workspace.root, detached: true, stdio: 'ignore' }).on('error', () => undefined).unref()
      return send(response, 200, { ok: true })
    }
    if (route === 'GET /api/events') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      response.write(': connected\n\n')
      listeners.add(response)
      void sendActivity([response])
      request.on('close', () => listeners.delete(response))
      return
    }
    if (route === 'POST /api/threads') {
      const body = parse(CommentBody, await readJson(request))
      const { threadId } = await service.user.comment(body)
      return send(response, 201, { threadId })
    }
    if (request.method === 'POST' && thread) {
      const [, id, action] = thread
      const body = await readJson(request)
      if (action === 'reply') await service.user.reply(id, parse(TextBody, body).text)
      if (action === 'validate') await service.user.validate(id)
      if (action === 'apply-now') await service.user.setApplyNow(id, parse(ApplyNowBody, body).applyNow)
      if (action === 'solve') await service.user.solve(id, parse(OptionalTextBody, body).text)
      return send(response, 200, { ok: true })
    }
    if (route === 'POST /api/reviewed') {
      const { id, reviewed, item } = parse(ReviewedBody, await readJson(request))
      if (item !== undefined) await service.user.setItemReviewed(id, item, reviewed)
      else await service.user.setReviewed(id, reviewed)
      return send(response, 200, { ok: true })
    }
    if (request.method === 'POST' && test) {
      const [, id, action] = test
      const body = await readJson(request)
      if (action === 'verdict') {
        await service.user.setVerdict(id, parse(VerdictBody, body).verdict)
        return send(response, 200, { ok: true })
      }
      const { threadId } = await service.user.challenge(id, parse(ChallengeBody, body))
      return send(response, 201, { threadId })
    }
    if (route === 'POST /api/batches') {
      const { batch } = await service.user.submitBatch()
      return send(response, 201, { batch })
    }
    throw new HttpError(404, `No route ${route}`)
  }

  const asset = async (response: ServerResponse, pathname: string) => {
    if (!options.webRoot) throw new HttpError(404, 'Web UI not built')
    const relative = normalize(pathname === '/' ? 'index.html' : pathname.slice(1))
    if (relative.startsWith('..')) throw new HttpError(404, 'Not found')
    let path = join(options.webRoot, relative)
    const found = await stat(path).catch(() => undefined)
    if (!found?.isFile()) path = join(options.webRoot, 'index.html')
    if (!(await stat(path).catch(() => undefined))?.isFile()) throw new HttpError(404, 'Web UI not built')
    response.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' })
    createReadStream(path).pipe(response)
  }

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    try {
      if (!isAllowedHost(request, options.host ?? DEFAULT_HOST)) throw new HttpError(403, 'Host not allowed')
      if (request.method !== 'GET' && request.method !== 'HEAD' && !isJson(request)) throw new HttpError(415, 'Writes need Content-Type: application/json')
      if (url.pathname.startsWith('/api/')) await api(request, response, url)
      else await asset(response, url.pathname)
    } catch (error) {
      if (error instanceof HttpError) return send(response, error.status, { error: error.message })
      if (error instanceof ReviewNotFoundError) return send(response, 404, { error: error.message })
      return send(response, 409, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  const close = () => {
    clearInterval(timer)
    for (const listener of listeners) listener.end()
  }

  return { handle, close }
}

/**
 * Serves the web UI on `host` (default 127.0.0.1), from `port` or the next free one among the following 20.
 * With `lsp`, also relays WebSocket `/lsp/<language>` to the language servers `lsp.servers` started in `lsp.cwd`, the repo root; see `attachLspRelay`.
 * `editor` is the command `POST /api/open` runs; see `editorCommand`.
 * Resolves the URL, on 127.0.0.1 when `host` is a wildcard such as 0.0.0.0, and a `close()` stopping everything.
 */
export const startHttpServer = async (
  service: ReviewService,
  options: { port: number; host?: string; webRoot?: string; lsp?: { cwd: string; servers: Record<string, string[]> }; editor?: string },
) => {
  const host = options.host || DEFAULT_HOST
  const workspace = options.lsp && { root: options.lsp.cwd, navigation: Object.keys(options.lsp.servers), editor: options.editor }
  const handler = createHttpHandler(service, { webRoot: options.webRoot, workspace, host })
  const server = createServer((request, response) => void handler.handle(request, response))
  const relay = options.lsp && attachLspRelay(server, { ...options.lsp, host })
  const listen = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, host, () => {
        server.off('error', reject)
        const address = server.address()
        resolve(typeof address === 'object' && address ? address.port : port)
      })
    })
  let port: number | undefined
  for (let candidate = options.port; port === undefined; candidate++) {
    try {
      port = await listen(candidate)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || candidate >= options.port + 20 || options.port === 0) throw error
    }
  }
  return {
    url: `http://${urlHost(host)}:${port}/`,
    close: () =>
      new Promise<void>(resolve => {
        handler.close()
        relay?.close()
        server.close(() => resolve())
      }),
  }
}
