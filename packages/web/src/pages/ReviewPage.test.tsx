import { parseDiff, type Review } from '@review-assistant/core'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { ReviewPage } from './ReviewPage.tsx'

const at = '2026-11-28T10:00:00.000Z'

const aReview = (overrides: Partial<Review> = {}): Review => ({
  branch: 'feat/x',
  base: 'base123',
  head: 'head456',
  points: [
    { id: 'p2', rank: 2, title: 'Exports both', explanation: 'e', chunks: [{ file: 'src/a.ts', range: { start: 3, end: 3 }, note: 'Export line' }], reviewed: true },
    { id: 'p1', rank: 1, title: 'Changes b', explanation: 'e', chunks: [{ file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'New value' }], reviewed: false },
  ],
  tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 1, end: 1 }, title: 'b is 3', summary: 'Pins new value', verdict: 'none' }],
  nonCriticalFiles: ['README.md'],
  threads: [],
  batches: [],
  revision: 1,
  ...overrides,
})

const files = parseDiff(
  ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,3 @@', ' const a = 1', '-const b = 2', '+const b = 3', ' export { a, b }', ''].join(
    '\n',
  ),
)

let review: Review | undefined
let requests: { method: string; path: string; body: unknown }[]
let eventSource: { listeners: Record<string, () => void>; close: () => void }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  review = aReview()
  requests = []
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    requests.push({ method, path: input, body })
    if (input === '/api/review') return review ? json(200, { review, files }) : json(404, { error: 'No review for this branch. Run /code-review-start in Claude Code.' })
    if (input.startsWith('/api/file')) return json(200, { text: input.includes('a.test.ts') ? 'it("b is 3", () => expect(b).toBe(3))\n' : 'const a = 1\nconst b = 3\nexport { a, b }\n' })
    if (input === '/api/batches' && !review?.threads.some(t => t.status === 'validated')) return json(409, { error: 'No validated batched thread to submit' })
    return json(200, { ok: true })
  })
  vi.stubGlobal(
    'EventSource',
    class {
      listeners: Record<string, () => void> = {}
      constructor() {
        eventSource = this
      }
      addEventListener(name: string, listener: () => void) {
        this.listeners[name] = listener
      }
      close() {}
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const posts = () => requests.filter(request => request.method === 'POST')
const chunk = () => screen.findByRole('region', { name: /^Chunk 1 of 1/ })
const codeLines = (element: HTMLElement) => [...element.querySelectorAll('.cm-line')].map(line => line.textContent)

describe('ReviewPage', () => {
  it('hints at /code-review-start when the branch has no review', async () => {
    review = undefined
    render(<ReviewPage />)
    expect(await screen.findByText(/Run \/code-review-start/)).toBeInTheDocument()
  })

  it('lists ranked points with their chunks, tests, progress, and collapsed non-critical files', async () => {
    render(<ReviewPage />)
    expect(await screen.findByText('points 1/2 · tests 0/1')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Review entries' })
    const text = nav.textContent!
    expect(text.indexOf('☐ #1 Changes b')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('☐ #1 Changes b')).toBeLessThan(text.indexOf('☑ #2 Exports both'))
    expect(within(nav).getByRole('button', { name: /src\/a\.ts:2-2\s*New value/ })).toBeInTheDocument()
    expect(within(nav).getByText('Pins new value')).toBeInTheDocument()
    expect(within(nav).queryByText('README.md')).not.toBeInTheDocument()

    await userEvent.click(within(nav).getByRole('button', { name: /Non-critical files \(1\)/ }))
    expect(within(nav).getByText('README.md')).toBeInTheDocument()
  })

  it('shows the focused point with its chunk code and checks it as reviewed', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /src\/a\.ts:2-2/ }))
    expect(screen.getByRole('heading', { name: '#1 Changes b' })).toBeInTheDocument()
    const card = await chunk()
    await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))

    await userEvent.click(screen.getByLabelText('Reviewed'))

    expect(posts()).toEqual([{ method: 'POST', path: '/api/reviewed', body: { id: 'p1', reviewed: true } }])
  })

  it('opens a thread on the selected lines with their snippet', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /src\/a\.ts:2-2/ }))
    const card = await chunk()
    await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
    const view = EditorView.findFromDOM(card.querySelector('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from, head: view.state.doc.line(2).to }, userEvent: 'select' }))

    await userEvent.click(screen.getByLabelText('Apply now'))
    await userEvent.type(screen.getByLabelText('Comment'), 'Why 3?')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))

    expect(posts()).toEqual([
      {
        method: 'POST',
        path: '/api/threads',
        body: { anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'const b = 3' }, kind: 'live', applyNow: true, text: 'Why 3?' },
      },
    ])
    await waitFor(() => expect(screen.queryByLabelText('Comment')).not.toBeInTheDocument())
  })

  it('shows the test list when a test is picked', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /b is 3/ }))
    const tests = screen.getByRole('region', { name: 'Tests' })
    expect(within(tests).getByRole('listitem', { name: 'b is 3' })).toHaveTextContent('src/a.test.ts:1-1')
  })

  it('shows a non-critical file whole', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /Non-critical files/ }))
    await userEvent.click(screen.getByRole('button', { name: 'README.md' }))
    const card = screen.getByRole('region', { name: 'README.md' })
    await waitFor(() => expect(codeLines(card)).toEqual(['const a = 1', 'const b = 3', 'export { a, b }', '']))
  })

  it('validates a proposal and submits the batch', async () => {
    review = aReview({
      threads: [
        {
          id: 'th1',
          anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'const b = 3' },
          kind: 'batched',
          status: 'proposed',
          applyNow: false,
          autoApplied: false,
          messages: [{ id: 'm1', author: 'agent', text: 'Make it 2.', at }],
        },
      ],
    })
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /src\/a\.ts:2-2/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Validate proposal' }))
    expect(posts().at(-1)).toMatchObject({ path: '/api/threads/th1/validate' })

    review = { ...review, threads: review.threads.map(t => ({ ...t, status: 'validated' as const })) }
    await act(async () => eventSource.listeners.change())
    await userEvent.click(await screen.findByRole('button', { name: 'Submit batch (1)' }))
    expect(posts().at(-1)).toMatchObject({ path: '/api/batches' })
  })

  it('reloads the review when the server reports a change', async () => {
    render(<ReviewPage />)
    await screen.findByText('points 1/2 · tests 0/1')
    review = aReview({ points: aReview().points.map(point => ({ ...point, reviewed: true })) })
    await act(async () => eventSource.listeners.change())
    expect(await screen.findByText('points 2/2 · tests 0/1')).toBeInTheDocument()
  })

  it('shows a refused action', async () => {
    review = aReview({
      threads: [
        {
          id: 'th1',
          anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: '' },
          kind: 'batched',
          status: 'validated',
          applyNow: false,
          autoApplied: false,
          messages: [],
        },
      ],
    })
    render(<ReviewPage />)
    review = aReview()
    await userEvent.click(await screen.findByRole('button', { name: 'Submit batch (1)' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No validated batched thread to submit')
  })

  it('tells that live comments need the Claude Code mod', async () => {
    render(<ReviewPage />)
    expect(await screen.findByText(/only while the Claude Code mod runs/)).toBeInTheDocument()
  })
})
