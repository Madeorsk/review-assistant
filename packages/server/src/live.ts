import { watch, type FSWatcher } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { REVIEW_FOLDER, type ReviewService } from '@review-assistant/core'

/** Time for a burst of file events, e.g. a write and its rename, to end before the review is read again. */
const SETTLE_MS = 20
const PING_MS = 15_000
const REWATCH_MS = 1000

export const MISSING_REVIEW = 'No review for this branch. Run /code-review-start in Claude Code.'

/** The review as the web UI shows it: at the current HEAD, with the branch diff. `missing` when the branch has no review. */
export const reviewState = async (service: ReviewService) => {
  const review = await service.read()
  if (!review) return { type: 'missing' as const, message: MISSING_REVIEW }
  const [files, head] = await Promise.all([service.readDiff(), service.headCommit()])
  return { type: 'review' as const, review: { ...review, head }, files }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Live updates of the review over WebSocket, through `upgrade`. Each message is JSON:
 * `{ type: 'review', review, files }`, `{ type: 'missing', message }` or `{ type: 'error', message }` for the review,
 * `{ type: 'activity', activity }` for what the agent is doing, `null` between turns.
 * A client gets both on connection, then each again whenever it changes: on file events in the review folder or on git's HEAD,
 * and on `notify()`. Clients not answering a ping within `pingMs` are dropped. `ready` resolves once the watching started.
 */
export const createLiveUpdates = (service: ReviewService, { pingMs = PING_MS } = {}) => {
  const sockets = new WebSocketServer({ noServer: true })
  const answered = new WeakSet<WebSocket>()
  const watchers: FSWatcher[] = []
  let last: { review?: string; activity?: number } = {}
  let checking = Promise.resolve()
  let settle: NodeJS.Timeout | undefined
  let rewatch: NodeJS.Timeout | undefined
  let closed = false

  const send = (targets: Iterable<WebSocket>, message: unknown) => {
    const text = JSON.stringify(message)
    for (const socket of targets) if (socket.readyState === socket.OPEN) socket.send(text)
  }
  const reviewMessage = () => reviewState(service).catch(error => ({ type: 'error' as const, message: messageOf(error) }))
  const activityMessage = async () => ({ type: 'activity' as const, activity: (await service.activity.read().catch(() => undefined)) ?? null })

  /** Sends the review and the activity to every client, each only when it changed since the last check. */
  const check = async () => {
    const [changedAt, head, activityAt] = await Promise.all([
      service.changedAt().catch(() => undefined),
      service.headCommit().catch(() => undefined),
      service.activity.changedAt().catch(() => undefined),
    ])
    if (activityAt !== last.activity) {
      last = { ...last, activity: activityAt }
      send(sockets.clients, await activityMessage())
    }
    const review = `${changedAt}:${head}`
    if (review !== last.review) {
      last = { ...last, review }
      send(sockets.clients, await reviewMessage())
    }
  }

  /** Checks for changes once the current burst of events settles. Checks never overlap. */
  const notify = () => {
    clearTimeout(settle)
    settle = setTimeout(() => {
      checking = checking.then(check).catch(() => undefined)
    }, SETTLE_MS)
  }

  const stopWatching = () => {
    for (const watcher of watchers.splice(0)) watcher.close()
  }

  /** Watches the review folder, created when missing, and git's HEAD and its log, which move on checkout, commit and reset. */
  const startWatching = async () => {
    const { root, gitDir } = await service.locations()
    const folder = join(root, REVIEW_FOLDER)
    await mkdir(folder, { recursive: true })
    const targets = [
      { path: folder, recursive: true, isRelevant: () => true },
      { path: gitDir, recursive: false, isRelevant: (name: string) => name === 'HEAD' },
      { path: join(gitDir, 'logs'), recursive: false, isRelevant: (name: string) => name === 'HEAD' },
    ]
    for (const target of targets) {
      let watcher: FSWatcher
      try {
        watcher = watch(target.path, { recursive: target.recursive }, (_, name) => {
          if (!name || target.isRelevant(name)) notify()
        })
      } catch {
        continue
      }
      watcher.on('error', () => {
        stopWatching()
        clearTimeout(rewatch)
        if (!closed) rewatch = setTimeout(() => void startWatching().catch(() => undefined), REWATCH_MS)
        notify()
      })
      watchers.push(watcher)
    }
  }

  sockets.on('connection', async socket => {
    answered.add(socket)
    socket.on('pong', () => answered.add(socket))
    send([socket], await reviewMessage())
    send([socket], await activityMessage())
  })

  const pinger = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!answered.has(socket)) {
        socket.terminate()
        continue
      }
      answered.delete(socket)
      socket.ping()
    }
  }, pingMs)

  const ready = startWatching().catch(() => undefined)
  notify()

  return {
    ready,
    notify,
    /** Accepts an upgrade request whose path and `Host` were checked. */
    upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => sockets.handleUpgrade(request, socket, head, ws => sockets.emit('connection', ws)),
    close: () => {
      closed = true
      clearInterval(pinger)
      clearTimeout(settle)
      clearTimeout(rewatch)
      stopWatching()
      for (const socket of sockets.clients) socket.terminate()
      sockets.close()
    },
  }
}
