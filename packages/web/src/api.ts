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

/** What Claude is doing right now, e.g. `Reading src/a.ts`, as the server streams it to `useReview`; `null` between turns. */
export const useActivity = () => useSyncExternalStore(subscribeActivity, () => activity)

export type ReviewState =
  | { status: 'loading' }
  | { status: 'missing'; message: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; review: Review; files: DiffFile[] }

/**
 * The branch review, reloaded whenever the server reports a change of the review file, and when its event stream reconnects.
 * `reload()` fetches it again at once, e.g. after an action. Only the latest reload's answer is kept, whatever order answers arrive in.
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
    if (request === latest.current) setState(next)
  }, [])
  useEffect(() => {
    void reload()
    const events = new EventSource('/api/events')
    let hasConnected = false
    events.addEventListener('open', () => {
      if (hasConnected) void reload()
      hasConnected = true
    })
    events.addEventListener('change', () => void reload())
    events.addEventListener('activity', event => setActivity(JSON.parse((event as MessageEvent<string>).data)))
    return () => events.close()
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
