import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { createGitRepo } from '@review-assistant/core/testing'
import { startHttpServer } from './http.ts'
import { createNodeService } from './services.ts'

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map(close => close()))
})

const anchor = { file: 'a.ts', range: { start: 1, end: 1 }, snippet: 'two' }

const setup = async (options: { webRoot?: string; port?: number; host?: string; editor?: string; workspace?: boolean } = {}) => {
  const repo = createGitRepo()
  repo.commit({ 'a.ts': 'one\n' })
  repo.git('switch', '-q', '-c', 'feat/x')
  repo.commit({ 'a.ts': 'two\n' })
  const service = createNodeService(repo.dir)
  const lsp = options.workspace || options.editor ? { cwd: repo.dir, servers: {} } : undefined
  const web = await startHttpServer(service, { port: options.port ?? 0, host: options.host, webRoot: options.webRoot, lsp, editor: options.editor })
  closers.push(web.close)
  const call = async (path: string, init?: { method?: string; body?: unknown }) => {
    const response = await fetch(new URL(path, web.url), {
      method: init?.method ?? 'GET',
      headers: { 'content-type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    })
    return { status: response.status, body: (await response.json()) as any }
  }
  return { repo, service, web, call }
}

describe('HTTP API', () => {
  it('answers 404 with a hint when the branch has no review', async () => {
    const { call } = await setup()
    expect(await call('/api/review')).toMatchObject({ status: 404, body: { error: expect.stringContaining('/code-review-start') } })
  })

  it('serves the review with its diff', async () => {
    const { call, service } = await setup()
    await service.start()
    const { status, body } = await call('/api/review')
    expect(status).toBe(200)
    expect(body.review.branch).toBe('feat/x')
    expect(body.files.map((f: { path: string }) => f.path)).toEqual(['a.ts'])
  })

  it('serves the current HEAD as the review head once a fix is committed', async () => {
    const { call, service, repo } = await setup()
    await service.start()
    repo.commit({ 'a.ts': 'three\n' })
    const head = repo.git('rev-parse', 'HEAD').trim()
    expect((await call('/api/review')).body.review.head).toBe(head)
    expect(await call('/api/file?path=a.ts')).toEqual({ status: 200, body: { text: 'three\n' } })
  })

  it('serves a file at HEAD, or 404', async () => {
    const { call, service } = await setup()
    await service.start()
    expect(await call('/api/file?path=a.ts')).toEqual({ status: 200, body: { text: 'two\n' } })
    expect((await call('/api/file?path=nope.ts')).status).toBe(404)
  })

  it('serves a file at the review base, or 404 when the base lacks it', async () => {
    const { call, service, repo } = await setup()
    await service.start()
    expect(await call('/api/file?path=a.ts&at=base')).toEqual({ status: 200, body: { text: 'one\n' } })
    repo.commit({ 'b.ts': 'new\n' })
    expect((await call('/api/file?path=b.ts&at=base')).status).toBe(404)
  })

  it.each(['../secret.txt', '/etc/passwd', 'a/../../x'])('refuses the path %s outside the repo', async path => {
    const { call, service } = await setup()
    await service.start()
    expect((await call(`/api/file?path=${encodeURIComponent(path)}`)).status).toBe(400)
  })

  it('opens a thread and runs it through reply, validate, apply now and solve', async () => {
    const { call, service } = await setup()
    await service.start()

    const { status, body } = await call('/api/threads', { method: 'POST', body: { anchor, kind: 'live', text: 'why?' } })
    expect(status).toBe(201)
    const id = body.threadId

    expect((await call(`/api/threads/${id}/reply`, { method: 'POST', body: { text: 'and?' } })).status).toBe(200)
    await service.agent.propose(id, 'fix it')
    expect((await call(`/api/threads/${id}/validate`, { method: 'POST' })).status).toBe(200)
    expect((await call(`/api/threads/${id}/apply-now`, { method: 'POST', body: { applyNow: true } })).status).toBe(200)
    expect((await call(`/api/threads/${id}/solve`, { method: 'POST', body: { text: 'thanks' } })).status).toBe(200)

    const thread = (await service.read())!.threads[0]
    expect(thread).toMatchObject({ status: 'solved', applyNow: true })
    expect(thread.messages.map(m => m.text)).toEqual(['why?', 'and?', 'fix it', 'thanks'])
  })

  it('rejects an invalid body with 400', async () => {
    const { call, service } = await setup()
    await service.start()
    const result = await call('/api/threads', { method: 'POST', body: { kind: 'urgent', text: '' } })
    expect(result.status).toBe(400)
    expect(result.body.error).toContain('anchor')
  })

  it('answers a refused transition with 409', async () => {
    const { call, service } = await setup()
    await service.start()
    const { body } = await call('/api/threads', { method: 'POST', body: { anchor, kind: 'live', text: 'why?' } })
    expect((await call(`/api/threads/${body.threadId}/validate`, { method: 'POST' })).status).toBe(409)
  })

  it('sets a test verdict, or challenges the test with a thread on it', async () => {
    const { call, service } = await setup()
    await service.start()
    await service.setTests([{ file: 'a.ts', range: { start: 1, end: 1 }, title: 'works' }])
    const [{ id }] = (await service.read())!.tests

    expect((await call(`/api/tests/${id}/verdict`, { method: 'POST', body: { verdict: 'ok' } })).status).toBe(200)
    expect((await service.read())!.tests[0].verdict).toBe('ok')

    const { status, body } = await call(`/api/tests/${id}/challenge`, { method: 'POST', body: { kind: 'batched', text: 'Never fails.' } })
    expect(status).toBe(201)
    const review = (await service.read())!
    expect(review.tests[0].verdict).toBe('challenged')
    expect(review.threads).toEqual([expect.objectContaining({ id: body.threadId, anchor: { testId: id }, kind: 'batched' })])
  })

  it('refuses a challenged verdict set directly, and an unknown test', async () => {
    const { call, service } = await setup()
    await service.start()
    expect((await call('/api/tests/nope/verdict', { method: 'POST', body: { verdict: 'challenged' } })).status).toBe(400)
    expect((await call('/api/tests/nope/verdict', { method: 'POST', body: { verdict: 'ok' } })).status).toBe(409)
  })

  it('checks a review point as reviewed', async () => {
    const { call, service } = await setup()
    await service.start()
    await service.setReviewPoints([{ rank: 1, title: 't', explanation: 'e', items: [{ kind: 'code', title: 'Chunk title', file: 'a.ts', range: { start: 1, end: 1 }, note: 'n' }] }])
    const [{ id }] = (await service.read())!.points
    expect((await call('/api/reviewed', { method: 'POST', body: { id, reviewed: true } })).status).toBe(200)
    expect((await service.read())!.points[0].reviewed).toBe(true)
  })

  it('checks one item of a review point', async () => {
    const { call, service } = await setup()
    await service.start()
    const items = [
      { kind: 'code' as const, title: 'One', file: 'a.ts', range: { start: 1, end: 1 }, note: 'n' },
      { kind: 'diagram' as const, title: 'Flow', svg: '<svg/>' },
    ]
    await service.setReviewPoints([{ rank: 1, title: 't', explanation: 'e', items }])
    const [{ id }] = (await service.read())!.points
    expect((await call('/api/reviewed', { method: 'POST', body: { id, reviewed: true, item: 1 } })).status).toBe(200)
    expect((await service.read())!.points[0]).toMatchObject({ reviewedItems: [1], reviewed: false })
  })

  it('submits the batched comments, or 409 when none waits', async () => {
    const { call, service } = await setup()
    await service.start()
    expect((await call('/api/batches', { method: 'POST' })).status).toBe(409)

    const { threadId } = await service.user.comment({ anchor, kind: 'batched', text: 'later' })
    const { status, body } = await call('/api/batches', { method: 'POST' })
    expect(status).toBe(201)
    expect(body.batch.threadIds).toEqual([threadId])
    expect((await service.read())!.threads[0].status).toBe('open')
  })
})

/** A client of `/api/live` on `web`: `next` resolves the next message of `type` passing `matches`, including ones already received. */
const openLive = async (web: { url: string }, options: { host?: string } = {}) => {
  const socket = new WebSocket(`ws://${new URL(web.url).host}/api/live`, { headers: options.host ? { host: options.host } : undefined })
  const received: any[] = []
  const waiting: (() => void)[] = []
  socket.on('message', data => {
    received.push(JSON.parse(data.toString()))
    for (const wake of waiting.splice(0)) wake()
  })
  await new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  closers.push(async () => socket.terminate())
  const next = async (type: string, matches: (message: any) => boolean = () => true): Promise<any> => {
    for (;;) {
      const index = received.findIndex(message => message.type === type && matches(message))
      if (index >= 0) return received.splice(0, index + 1).at(-1)
      await new Promise<void>(resolve => waiting.push(resolve))
    }
  }
  return { socket, next }
}

describe('live updates', () => {
  it('sends the review and the activity on connection', async () => {
    const { web, service } = await setup()
    await service.start()
    const live = await openLive(web)
    expect((await live.next('review')).review).toMatchObject({ branch: 'feat/x', revision: 1 })
    expect((await live.next('activity')).activity).toBeNull()
  })

  it('says the branch has no review, then sends the review once started', async () => {
    const { web, service } = await setup()
    const live = await openLive(web)
    expect((await live.next('missing')).message).toContain('/code-review-start')
    await service.start()
    expect((await live.next('review')).review.revision).toBe(1)
  }, 5000)

  it('pushes the review after a write through the API', async () => {
    const { web, service, call } = await setup()
    await service.start()
    const live = await openLive(web)
    await live.next('review')
    await call('/api/threads', { method: 'POST', body: { anchor, kind: 'live', text: 'ping' } })
    expect((await live.next('review', message => message.review.threads.length === 1)).review.threads[0].messages[0].text).toBe('ping')
  }, 5000)

  it('pushes the review when another process writes it, like the agent', async () => {
    const { web, service, repo } = await setup()
    await service.start()
    const live = await openLive(web)
    await live.next('review')
    await createNodeService(repo.dir).user.comment({ anchor, kind: 'live', text: 'from the agent' })
    expect((await live.next('review', message => message.review.threads.length === 1)).review.threads[0].messages[0].text).toBe('from the agent')
  }, 5000)

  it('pushes the review when a commit moves HEAD, the review file untouched', async () => {
    const { web, service, repo } = await setup()
    await service.start()
    const live = await openLive(web)
    const { review } = await live.next('review')
    repo.commit({ 'a.ts': 'three\n' })
    expect((await live.next('review', message => message.review.head !== review.head)).review.head).toBe(repo.git('rev-parse', 'HEAD').trim())
  }, 5000)

  it('pushes the agent activity each time it changes', async () => {
    const { web, service } = await setup()
    await service.start()
    const live = await openLive(web)
    expect((await live.next('activity')).activity).toBeNull()
    await service.activity.set('Reading a.ts')
    expect((await live.next('activity')).activity).toMatchObject({ text: 'Reading a.ts' })
  }, 5000)

  it('refuses the upgrade from a foreign host, and on an unknown path', async () => {
    const { web } = await setup()
    await expect(openLive(web, { host: 'evil.example' })).rejects.toThrow('Unexpected server response: 403')
    const unknown = new WebSocket(`ws://${new URL(web.url).host}/api/other`)
    await expect(new Promise((resolve, reject) => unknown.once('open', resolve).once('error', reject))).rejects.toThrow('Unexpected server response: 404')
  })
})

describe('repo images', () => {
  it('serves an image of the repo with its type, and refuses other files and paths outside the repo', async () => {
    const { web, repo } = await setup({ workspace: true })
    mkdirSync(join(repo.dir, 'docs'), { recursive: true })
    writeFileSync(join(repo.dir, 'docs', 'screen.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const image = await fetch(new URL('/api/image?path=docs/screen.png', web.url))
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47])

    expect((await fetch(new URL('/api/image?path=a.ts', web.url))).status).toBe(415)
    expect((await fetch(new URL('/api/image?path=docs/missing.png', web.url))).status).toBe(404)
    expect((await fetch(new URL(`/api/image?path=${encodeURIComponent('../x.png')}`, web.url))).status).toBe(400)
  })
})

describe('workspace', () => {
  it('tells the repo root and that navigation and the editor are off', async () => {
    const { call, repo } = await setup({ workspace: true })
    expect(await call('/api/workspace')).toEqual({ status: 200, body: { root: repo.dir, navigation: [], openInEditor: false } })
  })

  it('refuses to open a file without an editor', async () => {
    const { call } = await setup({ workspace: true })
    expect((await call('/api/open', { method: 'POST', body: { file: 'a.ts', line: 3 } })).status).toBe(404)
  })

  it('opens a repo file at a line with the configured editor command', async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'review-editor-')), 'args.json')
    const script = join(mkdtempSync(join(tmpdir(), 'review-editor-')), 'editor.mjs')
    writeFileSync(script, `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)))\n`)
    const { call, repo } = await setup({ editor: `${process.execPath} ${script} --goto {file}:{line}` })

    expect((await call('/api/workspace')).body.openInEditor).toBe(true)
    expect((await call('/api/open', { method: 'POST', body: { file: 'src/a.ts', line: 3 } })).status).toBe(200)

    await vi.waitFor(() => expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(['--goto', `${repo.dir}/src/a.ts:3`]), { timeout: 3000 })
  })

  it('refuses to open a path outside the repo', async () => {
    const { call } = await setup({ editor: 'true {file}' })
    expect((await call('/api/open', { method: 'POST', body: { file: '../x', line: 1 } })).status).toBe(400)
  })
})

describe('cross-site protection', () => {
  const raw = (url: string, options: { method?: string; headers?: Record<string, string>; body?: string }) =>
    new Promise<number>((resolve, reject) => {
      const request = httpRequest(url, { method: options.method ?? 'GET', headers: options.headers }, response => {
        response.resume()
        resolve(response.statusCode!)
      })
      request.on('error', reject)
      request.end(options.body)
    })

  it('serves on every interface with a wildcard host, its URL on 127.0.0.1', async () => {
    const { web, call, service } = await setup({ host: '0.0.0.0' })
    await service.start()
    expect(new URL(web.url).hostname).toBe('127.0.0.1')
    expect((await call('/api/review')).status).toBe(200)
  })

  it.each(['localhost', '127.0.0.1', '192.168.1.20', '[::1]'])('accepts the %s host on the server port', async name => {
    const { web, service } = await setup()
    await service.start()
    const port = new URL(web.url).port
    expect(await raw(new URL('/api/review', web.url).href, { headers: { host: `${name}:${port}` } })).toBe(200)
  })

  it.each(['evil.example', 'localhost:1', '127.0.0.1'])('refuses the host %s with 403', async host => {
    const { web, service } = await setup()
    await service.start()
    expect(await raw(new URL('/api/review', web.url).href, { headers: { host } })).toBe(403)
  })

  it('refuses a write that is not JSON with 415, before touching the review', async () => {
    const { web, service } = await setup()
    await service.start()
    const status = await raw(new URL('/api/threads', web.url).href, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ anchor, kind: 'live', text: 'why?' }),
    })
    expect(status).toBe(415)
    expect((await service.read())!.threads).toEqual([])
  })

  it('accepts a JSON write with a charset', async () => {
    const { web, service } = await setup()
    await service.start()
    const status = await raw(new URL('/api/threads', web.url).href, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ anchor, kind: 'live', text: 'why?' }),
    })
    expect(status).toBe(201)
  })
})

describe('web UI hosting', () => {
  it('serves the built web UI, falling back to index.html for app routes', async () => {
    const webRoot = mkdtempSync(join(tmpdir(), 'review-web-'))
    writeFileSync(join(webRoot, 'index.html'), '<div id="root"></div>')
    writeFileSync(join(webRoot, 'app.js'), 'console.log(1)')
    const { web } = await setup({ webRoot })

    const index = await fetch(new URL('/', web.url))
    expect(index.headers.get('content-type')).toContain('text/html')
    expect(await index.text()).toBe('<div id="root"></div>')
    expect((await fetch(new URL('/app.js', web.url))).headers.get('content-type')).toContain('javascript')
    expect(await (await fetch(new URL('/threads/123', web.url))).text()).toBe('<div id="root"></div>')
  })

  it('says when the web UI is not built', async () => {
    const { web } = await setup()
    const response = await fetch(new URL('/', web.url))
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Web UI not built' })
  })

  it('moves to the next port when the preferred one is taken', async () => {
    const blocker = createServer()
    const taken = await new Promise<number>(resolve => blocker.listen(0, '127.0.0.1', () => resolve((blocker.address() as { port: number }).port)))
    closers.push(() => new Promise(resolve => blocker.close(() => resolve())))

    const { web } = await setup({ port: taken })

    expect(web.url).not.toBe(`http://127.0.0.1:${taken}/`)
    expect(web.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/)
  })
})
