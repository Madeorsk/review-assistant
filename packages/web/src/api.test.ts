import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, useReview } from './api.ts'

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
  const review = (revision: number) => ({ branch: 'feat/x', base: 'b', head: 'h', points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision })

  const setup = () => {
    const responses: ((revision: number) => void)[] = []
    vi.stubGlobal(
      'fetch',
      () => new Promise<Response>(resolve => responses.push(revision => resolve(new Response(JSON.stringify({ review: review(revision), files: [] }), { status: 200 })))),
    )
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal(
      'EventSource',
      class {
        addEventListener(name: string, listener: () => void) {
          listeners[name] = listener
        }
        close() {}
      },
    )
    const hook = renderHook(() => useReview())
    const revision = () => {
      const { state } = hook.result.current
      return state.status === 'ready' ? state.review.revision : undefined
    }
    return { responses, listeners, revision }
  }

  it('keeps the newest review when an older reload answers last', async () => {
    const { responses, listeners, revision } = setup()
    act(() => listeners.change())
    await act(async () => responses[1](3))
    await act(async () => responses[0](2))
    expect(revision()).toBe(3)
  })

  it('reloads when the event stream reconnects, not on its first connection', async () => {
    const { responses, listeners, revision } = setup()
    act(() => listeners.open())
    expect(responses).toHaveLength(1)
    act(() => listeners.open())
    await act(async () => responses[1](5))
    expect(revision()).toBe(5)
  })
})
