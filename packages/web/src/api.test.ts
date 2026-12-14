import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, useActivity, useFileText, useLiveStatus, useReview } from './api.ts'
import { FakeSocket, lastSocket } from './testing/fake-socket.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api', () => {
  it('sends every write as JSON, with or without a body, as the server requires', async () => {
    const sent: { contentType: string | null; body: unknown }[] = []
    vi.stubGlobal('fetch', async (_input: string, init: RequestInit) => {
      sent.push({ contentType: new Headers(init.headers).get('content-type'), body: init.body })
      return new Response('{}', { status: 200 })
    })

    await api.validate('t1')
    await api.reply('t1', 'why?')

    expect(sent).toEqual([
      { contentType: 'application/json', body: '{}' },
      { contentType: 'application/json', body: '{"text":"why?"}' },
    ])
  })
})

describe('useReview', () => {
  const review = (revision: number, branch = 'feat/x') => ({ branch, base: 'b', head: 'h', points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision })

  const setup = () => {
    const responses: ((revision: number) => void)[] = []
    vi.stubGlobal(
      'fetch',
      () => new Promise<Response>(resolve => responses.push(revision => resolve(new Response(JSON.stringify({ review: review(revision), files: [] }), { status: 200 })))),
    )
    const hook = renderHook(() => ({ ...useReview(), live: useLiveStatus(), activity: useActivity() }))
    const revision = () => {
      const { state } = hook.result.current
      return state.status === 'ready' ? state.review.revision : undefined
    }
    return { hook, responses, revision }
  }

  it('shows each review the server pushes, and the agent activity', async () => {
    const { hook, revision } = setup()
    act(() => lastSocket().open())
    act(() => lastSocket().push({ type: 'review', review: review(4), files: [] }))
    expect(revision()).toBe(4)
    act(() => lastSocket().push({ type: 'activity', activity: { text: 'Reading a.ts', at: 'now' } }))
    expect(hook.result.current.activity).toMatchObject({ text: 'Reading a.ts' })
    act(() => lastSocket().push({ type: 'missing', message: 'No review' }))
    expect(hook.result.current.state).toEqual({ status: 'missing', message: 'No review' })
  })

  it('keeps the newest revision when an older answer arrives last, but takes another branch\'s review', async () => {
    const { hook, responses, revision } = setup()
    act(() => lastSocket().push({ type: 'review', review: review(3), files: [] }))
    await act(async () => responses[0](2))
    expect(revision()).toBe(3)
    act(() => lastSocket().push({ type: 'review', review: review(1, 'feat/y'), files: [] }))
    expect(hook.result.current.state).toMatchObject({ review: { branch: 'feat/y', revision: 1 } })
  })

  it('opens a new connection after losing it, saying so until it is back', async () => {
    vi.useFakeTimers()
    try {
      const { hook } = setup()
      expect(hook.result.current.live).toBe('connecting')
      act(() => lastSocket().open())
      expect(hook.result.current.live).toBe('live')

      act(() => lastSocket().drop())
      expect(hook.result.current.live).toBe('reconnecting')
      act(() => vi.advanceTimersByTime(250))
      expect(FakeSocket.opened).toHaveLength(2)
      act(() => lastSocket().drop())
      act(() => vi.advanceTimersByTime(10_000))
      expect(hook.result.current.live).toBe('offline')

      act(() => lastSocket().open())
      expect(hook.result.current.live).toBe('live')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens a new connection at once when the page shows again', () => {
    setup()
    act(() => lastSocket().drop())
    expect(FakeSocket.opened).toHaveLength(1)
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(FakeSocket.opened).toHaveLength(2)
  })
})

describe('useFileText', () => {
  it('keeps the text at the previous head until the new one arrives, and forgets it for another file', async () => {
    const answers = new Map<string, (text: string) => void>()
    vi.stubGlobal('fetch', (url: string) => new Promise<Response>(resolve => answers.set(url, text => resolve(new Response(JSON.stringify({ text }), { status: 200 })))))
    const hook = renderHook(({ path, head }) => useFileText(path, head), { initialProps: { path: 'keep.ts', head: 'h1' } })
    await act(async () => answers.get('/api/file?path=keep.ts')!('one'))
    expect(hook.result.current).toBe('one')

    answers.clear()
    hook.rerender({ path: 'keep.ts', head: 'h2' })
    expect(hook.result.current).toBe('one')
    await act(async () => answers.get('/api/file?path=keep.ts')!('two'))
    expect(hook.result.current).toBe('two')

    hook.rerender({ path: 'other.ts', head: 'h2' })
    expect(hook.result.current).toBeUndefined()
  })
})
