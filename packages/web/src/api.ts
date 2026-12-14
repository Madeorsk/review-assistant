import type { Activity, Anchor, DiffFile, Review, Thread } from '@review-assistant/core'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

const call = async <Result,>(path: string, init?: { method?: string; body?: unknown }): Promise<Result> => {
  const response = await fetch(path, {
    method: init?.method ?? 'GET',
    headers: init?.method ? { 'content-type': 'application/json' } : undefined,
    body: init?.method ? JSON.stringify(init.body ?? {}) : undefined,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(response.status, body.error ?? response.statusText)
  return body
}

const post = (path: string, body?: unknown) => call(path, { method: 'POST', body })

/** The review server's HTTP API, served from the same origin as the page. */
export const api = {
  review: () => call<{ review: Review; files: DiffFile[] }>('/api/review'),
  file: (path: string) => call<{ text: string }>(`/api/file?path=${encodeURIComponent(path)}`).then(result => result.text),
  comment: (input: { anchor: Anchor; kind: Thread['kind']; applyNow: boolean; text: string }) => post('/api/threads', input),
  reply: (threadId: string, text: string) => post(`/api/threads/${threadId}/reply`, { text }),
  validate: (threadId: string) => post(`/api/threads/${threadId}/validate`),
  setApplyNow: (threadId: string, applyNow: boolean) => post(`/api/threads/${threadId}/apply-now`, { applyNow }),
  solve: (threadId: string) => post(`/api/threads/${threadId}/solve`),
  /** Checks a whole point, or with `item` one of its items. */
  setReviewed: (pointId: string, reviewed: boolean, item?: number) => post('/api/reviewed', item === undefined ? { id: pointId, reviewed } : { id: pointId, reviewed, item }),
  setVerdict: (testId: string, verdict: 'none' | 'ok') => post(`/api/tests/${testId}/verdict`, { verdict }),
  challenge: (testId: string, input: { kind: Thread['kind']; applyNow: boolean; text: string }) => post(`/api/tests/${testId}/challenge`, input),
  submitBatch: () => post('/api/batches'),
  workspace: () => call<Workspace>('/api/workspace'),
  open: (file: string, line: number) => post('/api/open', { file, line }),
}

/** What the server offers beyond the review. `root` is the repo root's absolute path, `null` when unknown. */
export type Workspace = { root: string | null; navigation: string[]; openInEditor: boolean }

/** The server's workspace, `undefined` while loading or when the server does not tell. */
export const useWorkspace = () => {
  const [workspace, setWorkspace] = useState<Workspace>()
  useEffect(() => {
    let isCurrent = true
    api
      .workspace()
      .then(result => isCurrent && setWorkspace(result))
      .catch(() => undefined)
    return () => {
      isCurrent = false
    }
  }, [])
  return workspace
}

let activity: Activity | null = null
const activityListeners = new Set<() => void>()

const setActivity = (next: Activity | null) => {
  activity = next
  for (const listener of activityListeners) listener()
}

const subscribeActivity = (listener: () => void) => {
  activityListeners.add(listener)
  return () => activityListeners.delete(listener)
}

/** What Claude is doing right now, e.g. `Reading src/a.ts`, as the server pushes it to `useReview`; `null` between turns. */
export const useActivity = () => useSyncExternalStore(subscribeActivity, () => activity)

/** The live connection: `connecting` before it first opens, `reconnecting` once lost, `offline` when lost for `OFFLINE_AFTER_MS`. */
export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'offline'

/** Waits before each new attempt after a lost connection, the last one repeating. */
const RETRY_MS = [250, 500, 1000, 2000, 4000]
const OFFLINE_AFTER_MS = 10_000

let liveStatus: LiveStatus = 'connecting'
const liveListeners = new Set<() => void>()

const setLiveStatus = (next: LiveStatus) => {
  liveStatus = next
  for (const listener of liveListeners) listener()
}

const subscribeLive = (listener: () => void) => {
  liveListeners.add(listener)
  return () => liveListeners.delete(listener)
}

/** The state of the live connection `useReview` holds. */
export const useLiveStatus = () => useSyncExternalStore(subscribeLive, () => liveStatus)

export type ReviewState =
  | { status: 'loading' }
  | { status: 'missing'; message: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; review: Review; files: DiffFile[] }

/** What the server pushes on `/api/live`. */
type LiveMessage =
  | { type: 'review'; review: Review; files: DiffFile[] }
  | { type: 'missing' | 'error'; message: string }
  | { type: 'activity'; activity: Activity | null }

/** `next`, unless it is an older revision of the review shown: answers to reloads and pushes can cross. */
const newer = (current: ReviewState, next: ReviewState) =>
  current.status === 'ready' && next.status === 'ready' && next.review.branch === current.review.branch && next.review.revision < current.review.revision ? current : next

/**
 * The branch review, pushed by the server over WebSocket `/api/live` on every change, with the agent's activity.
 * A lost connection is opened again, at once when the page shows again, and each new connection starts with the whole review.
 * `reload()` fetches it at once over HTTP, e.g. after an action. An older revision never replaces a newer one.
 */
export const useReview = () => {
  const [state, setState] = useState<ReviewState>({ status: 'loading' })
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const request = ++latest.current
    let next: ReviewState
    try {
      const { review, files } = await api.review()
      next = { status: 'ready', review, files }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      next = error instanceof ApiError && error.status === 404 ? { status: 'missing', message } : { status: 'error', message }
    }
    if (request === latest.current) setState(current => newer(current, next))
  }, [])
  useEffect(() => {
    void reload()
    setLiveStatus('connecting')
    let socket: WebSocket | undefined
    let attempt = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let offline: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const connect = () => {
      clearTimeout(retry)
      const opened = new WebSocket(new URL('/api/live', window.location.href.replace(/^http/, 'ws')))
      socket = opened
      opened.onopen = () => {
        attempt = 0
        clearTimeout(offline)
        setLiveStatus('live')
      }
      opened.onmessage = event => {
        const message = JSON.parse(String(event.data)) as LiveMessage
        if (message.type === 'activity') return setActivity(message.activity)
        const next: ReviewState = message.type === 'review' ? { status: 'ready', review: message.review, files: message.files } : { status: message.type, message: message.message }
        setState(current => newer(current, next))
      }
      opened.onclose = () => {
        if (stopped || socket !== opened) return
        if (liveStatus === 'live' || liveStatus === 'connecting') {
          setLiveStatus('reconnecting')
          offline = setTimeout(() => setLiveStatus('offline'), OFFLINE_AFTER_MS)
        }
        retry = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)])
      }
    }
    const onShow = () => {
      if (document.visibilityState === 'visible' && socket?.readyState === WebSocket.CLOSED) connect()
    }
    connect()
    document.addEventListener('visibilitychange', onShow)
    return () => {
      stopped = true
      clearTimeout(retry)
      clearTimeout(offline)
      document.removeEventListener('visibilitychange', onShow)
      socket?.close()
    }
  }, [reload])
  return { state, reload }
}

const fileTexts = new Map<string, Promise<string>>()

/** File text at HEAD, fetched once per path and head commit; a failed fetch is forgotten so a later call retries. */
const fileText = (path: string, head?: string) => {
  const key = `${head ?? ''}:${path}`
  let text = fileTexts.get(key)
  if (!text) {
    text = api.file(path)
    text.catch(() => fileTexts.delete(key))
    fileTexts.set(key, text)
  }
  return text
}

/**
 * Text of a repo file at HEAD, fetched again when `path` or `head` changes; `undefined` while a new path loads, `''` when missing.
 * When only `head` changes, the text at the previous head stays until the new one arrives.
 */
export const useFileText = (path: string | undefined, head?: string) => {
  const [loaded, setLoaded] = useState<{ path: string; text: string }>()
  useEffect(() => {
    if (!path) return
    let isCurrent = true
    fileText(path, head)
      .then(text => isCurrent && setLoaded({ path, text }))
      .catch(() => isCurrent && setLoaded({ path, text: '' }))
    return () => {
      isCurrent = false
    }
  }, [path, head])
  return path && loaded?.path === path ? loaded.text : undefined
}
