import type { Review, Thread } from '@review-assistant/core'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TestList } from './TestList.tsx'

const review: Review = {
  branch: 'feat/x',
  base: 'b',
  head: 'h',
  points: [],
  tests: [
    { id: 't1', file: 'src/a.test.ts', range: { start: 2, end: 2 }, title: 'b is 3', summary: 'Pins the new value', verdict: 'none' },
    { id: 't2', file: 'src/a.test.ts', range: { start: 3, end: 3 }, title: 'a stays 1', verdict: 'ok' },
  ],
  nonCriticalFiles: [],
  threads: [],
  batches: [],
  revision: 1,
}

const challenge: Thread = {
  id: 'th1',
  anchor: { testId: 't1' },
  kind: 'live',
  status: 'open',
  applyNow: false,
  autoApplied: false,
  messages: [{ id: 'm1', author: 'user', text: 'This passes with any value.', at: '2026-11-28T10:00:00.000Z' }],
}

let posts: { path: string; body: unknown }[]

beforeEach(() => {
  posts = []
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ path, body: JSON.parse(String(init.body)) })
    const text = ['import { a, b } from "./a"', 'it("b is 3", () => expect(b).toBe(3))', 'it("a stays 1", () => expect(a).toBe(1))'].join('\n')
    return new Response(JSON.stringify(path.startsWith('/api/file') ? { text } : { ok: true }), { status: 200 })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const show = (overrides: Partial<Review> = {}) =>
  render(<TestList review={{ ...review, ...overrides }} files={[]} navigation={undefined} act={action => void action()} />)
const row = (title: string) => screen.getByRole('listitem', { name: title })

describe('TestList', () => {
  it('lists each test with its title, detail when present, and file', () => {
    show()
    expect(within(row('b is 3')).getByText('Pins the new value')).toBeInTheDocument()
    expect(within(row('b is 3')).getByText('src/a.test.ts:2-2')).toBeInTheDocument()
    expect(within(row('a stays 1')).getByText('src/a.test.ts:3-3')).toBeInTheDocument()
  })

  it('marks a test OK, and an OK test back to none', async () => {
    show()
    await userEvent.click(within(row('b is 3')).getByRole('button', { name: 'OK' }))
    await userEvent.click(within(row('a stays 1')).getByRole('button', { name: 'OK' }))
    expect(posts).toEqual([
      { path: '/api/tests/t1/verdict', body: { verdict: 'ok' } },
      { path: '/api/tests/t2/verdict', body: { verdict: 'none' } },
    ])
    expect(within(row('a stays 1')).getByRole('button', { name: 'OK' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('focuses a test on press', async () => {
    const onFocus = vi.fn()
    render(<TestList review={review} focusedTest="t1" onFocus={onFocus} files={[]} navigation={undefined} act={action => void action()} />)
    await userEvent.click(within(row('a stays 1')).getByText('a stays 1'))
    expect(onFocus).toHaveBeenLastCalledWith('t2')
  })

  it('challenges a test through the composer, live or batched', async () => {
    show()
    await userEvent.click(within(row('b is 3')).getByRole('button', { name: 'Challenge' }))
    await userEvent.click(within(row('b is 3')).getByLabelText('Batched: sent with the batch'))
    await userEvent.type(within(row('b is 3')).getByLabelText('Comment'), 'This passes with any value.')
    await userEvent.click(within(row('b is 3')).getByRole('button', { name: 'Comment' }))
    expect(posts).toEqual([{ path: '/api/tests/t1/challenge', body: { kind: 'batched', applyNow: false, text: 'This passes with any value.' } }])
    await waitFor(() => expect(within(row('b is 3')).queryByLabelText('Comment')).not.toBeInTheDocument())
  })

  it('shows the threads of a challenged test under it', () => {
    show({ threads: [challenge], tests: review.tests.map(test => (test.id === 't1' ? { ...test, verdict: 'challenged' } : test)) })
    expect(within(row('b is 3')).getByRole('article', { name: 'Thread on test: b is 3' })).toHaveTextContent('This passes with any value.')
    expect(within(row('a stays 1')).queryByRole('article')).not.toBeInTheDocument()
  })

  it('shows the code of a test on demand, limited to its lines', async () => {
    show()
    expect(row('b is 3').querySelector('.cm-line')).toBeNull()
    await userEvent.click(within(row('b is 3')).getByRole('button', { name: 'Code' }))
    await waitFor(() => expect([...row('b is 3').querySelectorAll('.cm-line')].map(line => line.textContent)).toEqual(['it("b is 3", () => expect(b).toBe(3))']))
  })
})
