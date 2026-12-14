import { parseDiff, type Review } from '@review-assistant/core'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { lastSocket } from '../testing/fake-socket.ts'
import { ReviewPage } from './ReviewPage.tsx'

const at = '2026-11-28T10:00:00.000Z'

const aReview = (overrides: Partial<Review> = {}): Review => ({
  branch: 'feat/x',
  base: 'base123',
  head: 'head456',
  points: [
    { id: 'p2', rank: 2, title: 'Exports both', explanation: 'e', items: [{ kind: 'code', title: 'Item title', file: 'src/a.ts', range: { start: 3, end: 3 }, note: 'Export line' }], reviewed: true },
    { id: 'p1', rank: 1, title: 'Changes b', explanation: 'e', items: [{ kind: 'code', title: 'Item title', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'New value' }], reviewed: false },
  ],
  tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 1, end: 1 }, title: 'b is 3', summary: 'Pins new value', verdict: 'none' }],
  nonCriticalFiles: ['README.md'],
  threads: [],
  batches: [],
  revision: 1,
  ...overrides,
})

const files = parseDiff(
  [
    ...['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,3 @@', ' const a = 1', '-const b = 2', '+const b = 3', ' export { a, b }'],
    ...['diff --git a/README.md b/README.md', '--- a/README.md', '+++ b/README.md', '@@ -1,1 +1,2 @@', ' const a = 1', '+const b = 3'],
    ...['diff --git a/src/a.test.ts b/src/a.test.ts', '--- a/src/a.test.ts', '+++ b/src/a.test.ts', '@@ -1,1 +1,1 @@', '-old', '+it("b is 3", () => expect(b).toBe(3))'],
    '',
  ].join('\n'),
)

let review: Review | undefined
let requests: { method: string; path: string; body: unknown }[]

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
    if (input === '/api/batches' && !review?.threads.some(t => t.status === 'draft')) return json(409, { error: 'No batched comment to submit' })
    return json(200, { ok: true })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const posts = () => requests.filter(request => request.method === 'POST')
const point = (title: string) => screen.getByRole('article', { name: title })
const item = () => within(point('Changes b')).findByRole('region', { name: /^Item 1 of 1/ })
const codeLines = (element: HTMLElement) => [...element.querySelectorAll('.cm-line')].map(line => line.textContent)

describe('ReviewPage', () => {
  it('hints at /code-review-start when the branch has no review', async () => {
    review = undefined
    render(<ReviewPage />)
    expect(await screen.findByText(/Run \/code-review-start/)).toBeInTheDocument()
  })

  it('lists progress, ranked points with their checks, test verdict counts, and collapsed non-critical files', async () => {
    render(<ReviewPage />)
    expect(await screen.findByText('points 1/2 · tests 0/1')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Review entries' })
    const points = within(nav).getAllByRole('button', { name: /^#\d+ / })
    expect(points.map(button => button.getAttribute('aria-label'))).toEqual(['#1 Changes b', '#2 Exports both'])
    expect(within(points[0]).getByRole('img', { name: 'not reviewed' })).toBeInTheDocument()
    expect(within(points[1]).getByRole('img', { name: 'reviewed' })).toBeInTheDocument()
    expect(within(nav).getByText('Points reviewed').parentElement).toHaveTextContent('1/2')
    expect(within(nav).getByText('Tests judged').parentElement).toHaveTextContent('0/1')
    expect(within(nav).getByRole('button', { name: /1 tests/ })).toHaveTextContent('0 OK0 challenged1 to judge')
    expect(within(nav).queryByText('README.md')).not.toBeInTheDocument()

    await userEvent.click(within(nav).getByRole('button', { name: /Other changed files \(1\)/ }))
    expect(within(nav).getByText('README.md')).toBeInTheDocument()
  })

  it('stacks every point open, reviewed ones too, the picked one focused', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: '#1 Changes b' }))
    expect(point('Changes b')).toHaveAttribute('aria-current', 'true')
    expect(point('Exports both')).not.toHaveAttribute('aria-current')
    const card = await item()
    await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
    expect(within(point('Exports both')).getByRole('region', { name: /^Item 1 of 1/ })).toBeInTheDocument()

    await userEvent.click(within(point('Changes b')).getByRole('checkbox', { name: 'Reviewed' }))

    expect(posts()).toEqual([{ method: 'POST', path: '/api/reviewed', body: { id: 'p1', reviewed: true } }])
  })

  it('scrolls to the picked point again when its entry is pressed while already focused', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ReviewPage />)
    const entry = await screen.findByRole('button', { name: '#1 Changes b' })
    await userEvent.click(entry)
    await waitFor(() => expect(scrolled.mock.contexts).toContain(point('Changes b')))

    scrolled.mockClear()
    await userEvent.click(entry)

    await waitFor(() => expect(scrolled.mock.contexts).toContain(point('Changes b')))
  })

  it('opens a thread on the selected lines with their snippet', async () => {
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: '#1 Changes b' }))
    const card = await item()
    await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
    const view = EditorView.findFromDOM(card.querySelector('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from, head: view.state.doc.line(2).to }, userEvent: 'select' }))

    await userEvent.click(screen.getByRole('checkbox', { name: 'Apply now' }))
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
    await userEvent.click(await screen.findByRole('button', { name: /1 tests/ }))
    const tests = screen.getByRole('region', { name: 'Tests' })
    expect(within(tests).getByRole('listitem', { name: 'b is 3' })).toHaveTextContent('src/a.test.ts:1-1')
  })

  it('ends with the other changed files folded, test files left out, each opening on its changes', async () => {
    render(<ReviewPage />)
    const section = await screen.findByRole('region', { name: 'Other changed files' })
    const readme = within(section).getByRole('button', { name: /README\.md/ })
    expect(within(section).getAllByRole('listitem')).toHaveLength(1)
    expect(readme).toHaveAttribute('aria-expanded', 'false')
    expect(readme).toHaveTextContent('README.md+1 -0')

    await userEvent.click(readme)

    expect(readme).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(codeLines(within(section).getByRole('region', { name: 'Changes of README.md' }))).toEqual(['const a = 1', 'const b = 3']))
  })

  it('marks an other changed file the agent did not call non-critical as not covered', async () => {
    review = aReview({ nonCriticalFiles: [] })
    render(<ReviewPage />)
    const section = await screen.findByRole('region', { name: 'Other changed files' })
    expect(within(section).getByRole('button', { name: /README\.md/ })).toHaveTextContent('not covered')
  })

  it('opens a file picked in the sidebar and scrolls to it', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: /Other changed files \(1\)/ }))
    await userEvent.click(screen.getByRole('button', { name: 'README.md' }))

    const section = screen.getByRole('region', { name: 'Other changed files' })
    expect(within(section).getByRole('button', { name: /README\.md/ })).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(scrolled.mock.contexts).toContain(within(section).getByRole('listitem')))
  })

  it('validates a proposal', async () => {
    review = aReview({
      threads: [
        {
          id: 'th1',
          anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'const b = 3' },
          kind: 'live',
          status: 'proposed',
          applyNow: false,
          autoApplied: false,
          messages: [{ id: 'm1', author: 'agent', text: 'Make it 2.', at }],
        },
      ],
    })
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: '#1 Changes b' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Validate proposal' }))
    expect(posts().at(-1)).toMatchObject({ path: '/api/threads/th1/validate' })
  })

  it('counts the batched drafts and submits them', async () => {
    const draft = {
      id: 'th1',
      anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'const b = 3' },
      kind: 'batched' as const,
      status: 'draft' as const,
      applyNow: false,
      autoApplied: false,
      messages: [{ id: 'm1', author: 'user' as const, text: 'Rename it.', at }],
    }
    review = aReview({ threads: [draft, { ...draft, id: 'th2' }] })
    render(<ReviewPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Submit batch (2)' }))
    expect(posts().at(-1)).toMatchObject({ path: '/api/batches' })
  })

  it('shows the review the server pushes', async () => {
    render(<ReviewPage />)
    await screen.findByText('points 1/2 · tests 0/1')
    review = aReview({ points: aReview().points.map(point => ({ ...point, reviewed: true })) })
    await act(async () => lastSocket().push({ type: 'review', review, files }))
    expect(await screen.findByText('points 2/2 · tests 0/1')).toBeInTheDocument()
  })

  it('shows what Claude is doing under a thread it answers, as the server streams it', async () => {
    const question = {
      id: 'th1',
      anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'const b = 3' },
      kind: 'live' as const,
      status: 'open' as const,
      applyNow: false,
      autoApplied: false,
      messages: [{ id: 'm1', author: 'user' as const, text: 'Why 3?', at }],
    }
    review = aReview({ threads: [question] })
    render(<ReviewPage />)
    const status = within(await screen.findByRole('article', { name: 'Thread on src/a.ts:2-2' })).getByRole('status')
    const stream = (activity: unknown) => act(async () => lastSocket().push({ type: 'activity', activity }))
    await stream({ text: 'Reading src/a.ts', at })
    expect(status).toHaveTextContent('Claude is answering…Reading src/a.ts')
    await stream(null)
    expect(status).toHaveTextContent(/^Claude is answering…$/)
  })

  it('shows a refused action', async () => {
    review = aReview({
      threads: [
        {
          id: 'th1',
          anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: '' },
          kind: 'batched',
          status: 'draft',
          applyNow: false,
          autoApplied: false,
          messages: [],
        },
      ],
    })
    render(<ReviewPage />)
    review = aReview()
    await userEvent.click(await screen.findByRole('button', { name: 'Submit batch (1)' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No batched comment to submit')
  })

  describe('keyboard', () => {
    /** The focused point, and its focused item card when one is. */
    const focusedItem = () => {
      const article = screen.getAllByRole('article').find(element => element.getAttribute('aria-current') === 'true')
      const item = article?.querySelector('section[aria-current="true"]')
      return [article?.getAttribute('aria-label'), item?.getAttribute('aria-label')?.split(':')[0] ?? 'header']
    }

    it('steps through point headers and their items with j and k, reviewed points included, stopping at the ends', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      expect(focusedItem()).toEqual([undefined, 'header'])
      await userEvent.keyboard('j')
      expect(focusedItem()).toEqual(['Changes b', 'header'])
      await userEvent.keyboard('k')
      expect(focusedItem()).toEqual(['Changes b', 'header'])
      await userEvent.keyboard('j')
      expect(focusedItem()).toEqual(['Changes b', 'Item 1 of 1'])
      await userEvent.keyboard('j')
      expect(focusedItem()).toEqual(['Exports both', 'header'])
      await userEvent.keyboard('j')
      expect(focusedItem()).toEqual(['Exports both', 'Item 1 of 1'])
      await userEvent.keyboard('j')
      expect(focusedItem()).toEqual(['Exports both', 'Item 1 of 1'])
      await userEvent.keyboard('k')
      expect(focusedItem()).toEqual(['Exports both', 'header'])
    })

    it('steps through items with the Down and Up arrows', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('{ArrowDown}{ArrowDown}')
      expect(focusedItem()).toEqual(['Changes b', 'Item 1 of 1'])
      await userEvent.keyboard('{ArrowUp}')
      expect(focusedItem()).toEqual(['Changes b', 'header'])
    })

    it('checks the focused item with Enter and moves to the next unchecked item', async () => {
      const items = [
        { kind: 'code' as const, title: 'First', file: 'src/a.ts', range: { start: 1, end: 1 }, note: 'n' },
        { kind: 'text' as const, title: 'Second', markdown: 'Why it matters.' },
      ]
      review = aReview({ points: [{ ...aReview().points[1], items }, aReview().points[0]] })
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('jj{Enter}')
      expect(posts()).toEqual([{ method: 'POST', path: '/api/reviewed', body: { id: 'p1', reviewed: true, item: 0 } }])
      expect(focusedItem()).toEqual(['Changes b', 'Item 2 of 2'])

      await userEvent.click(within(point('Changes b')).getAllByRole('checkbox', { name: 'Item reviewed' })[1])
      expect(posts().at(-1)).toEqual({ method: 'POST', path: '/api/reviewed', body: { id: 'p1', reviewed: true, item: 1 } })
    })

    it('jumps with u to the first unchecked item, skipping point titles and checked items', async () => {
      const items = [
        { kind: 'text' as const, title: 'First', markdown: 'Already read.' },
        { kind: 'code' as const, title: 'Second', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'n' },
      ]
      review = aReview({ points: [{ ...aReview().points[1], items, reviewedItems: [0] }, { ...aReview().points[0], reviewedItems: [0] }] })
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('u')
      expect(focusedItem()).toEqual(['Changes b', 'Item 2 of 2'])

      await userEvent.keyboard('jj')
      expect(focusedItem()).toEqual(['Exports both', 'Item 1 of 1'])
      await userEvent.keyboard('u')
      expect(focusedItem()).toEqual(['Changes b', 'Item 2 of 2'])
    })

    it('jumps with u to the first test left to judge once every item is checked', async () => {
      review = aReview({ points: aReview().points.map(point => ({ ...point, reviewedItems: [0] })) })
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('u')
      const tests = screen.getByRole('region', { name: 'Tests' })
      expect(within(tests).getByRole('listitem', { name: 'b is 3' })).toHaveAttribute('aria-current', 'true')
    })

    it('leaves the arrows to the code view when it has the focus', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('j')
      const card = await item()
      await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
      ;(card.querySelector('.cm-content') as HTMLElement).focus()
      await userEvent.keyboard('{ArrowDown}')
      expect(point('Changes b')).toHaveAttribute('aria-current', 'true')
    })

    it('checks the whole point with Enter or Space on its header, and unchecks a checked one', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('j{Enter}jj ')
      expect(posts()).toEqual([
        { method: 'POST', path: '/api/reviewed', body: { id: 'p1', reviewed: true } },
        { method: 'POST', path: '/api/reviewed', body: { id: 'p2', reviewed: false } },
      ])
    })

    it('focuses the next unreviewed point once one is checked, by key or by its checkbox', async () => {
      const third = { id: 'p3', rank: 3, title: 'Adds c', explanation: 'e', items: [{ kind: 'code' as const, title: 'Item title', file: 'src/a.ts', range: { start: 3, end: 3 }, note: 'Export' }], reviewed: false }
      review = aReview({ points: [...aReview().points, third] })
      render(<ReviewPage />)
      await screen.findByText('points 1/3 · tests 0/1')
      await userEvent.keyboard('j{Enter}')
      expect(point('Adds c')).toHaveAttribute('aria-current', 'true')

      await userEvent.click(within(point('Adds c')).getByRole('checkbox', { name: 'Reviewed' }))
      expect(point('Changes b')).toHaveAttribute('aria-current', 'true')
    })

    it('keeps the focus when unchecking a point', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('jjj ')
      expect(focusedItem()).toEqual(['Exports both', 'header'])
    })

    it('no longer checks a point with x', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('jx')
      expect(posts()).toEqual([])
    })

    it('opens a comment on the focused code item with c, the cursor in the comment box', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('j')
      const card = await item()
      await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
      await userEvent.keyboard('c')
      const box = await within(card).findByLabelText('Comment')
      await waitFor(() => expect(box).toHaveFocus())
      expect(within(card).getByRole('region', { name: 'Comment on src/a.ts:2-2' })).toBeInTheDocument()
    })

    it('opens no comment on the next point after c on the previous one', async () => {
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 0/1')
      await userEvent.keyboard('j')
      const card = await item()
      await waitFor(() => expect(codeLines(card)).toEqual(['const b = 3']))
      await userEvent.keyboard('c')
      await within(card).findByLabelText('Comment')
      await userEvent.click(screen.getByRole('button', { name: '#2 Exports both' }))
      const next = within(point('Exports both')).getByRole('region', { name: /^Item 1 of 1/ })
      await waitFor(() => expect(codeLines(next)).toEqual(['export { a, b }']))
      expect(within(point('Exports both')).queryByLabelText('Comment')).not.toBeInTheDocument()
    })

    it('marks the focused test OK with o and opens its challenge with h', async () => {
      render(<ReviewPage />)
      await userEvent.click(await screen.findByRole('button', { name: /1 tests/ }))
      await userEvent.keyboard('o')
      expect(posts()).toEqual([{ method: 'POST', path: '/api/tests/t1/verdict', body: { verdict: 'ok' } }])
      await userEvent.keyboard('h')
      const box = await screen.findByLabelText('Comment')
      await waitFor(() => expect(box).toHaveFocus())
    })

    it('switches to the tests with t, moves with the arrows, and marks OK with Enter or Space, focusing the next unjudged test', async () => {
      const tests = [
        { id: 't1', file: 'src/a.test.ts', range: { start: 1, end: 1 }, title: 'b is 3', verdict: 'none' as const },
        { id: 't2', file: 'src/a.test.ts', range: { start: 2, end: 2 }, title: 'a is 1', verdict: 'ok' as const },
        { id: 't3', file: 'src/a.test.ts', range: { start: 3, end: 3 }, title: 'exports both', verdict: 'none' as const },
      ]
      review = aReview({ tests })
      render(<ReviewPage />)
      await screen.findByText('points 1/2 · tests 1/3')
      const focusedTest = () => screen.getAllByRole('listitem').find(item => item.getAttribute('aria-current') === 'true')?.getAttribute('aria-label')

      await userEvent.keyboard('t')
      expect(focusedTest()).toBe('b is 3')
      await userEvent.keyboard('{ArrowDown}')
      expect(focusedTest()).toBe('a is 1')
      await userEvent.keyboard('{ArrowUp}{Enter}')
      expect(focusedTest()).toBe('exports both')
      await userEvent.keyboard(' ')
      expect(posts().map(post => post.path)).toEqual(['/api/tests/t1/verdict', '/api/tests/t3/verdict'])

      await userEvent.keyboard('t')
      expect(point('Changes b')).toHaveAttribute('aria-current', 'true')
    })

    it('ignores the keys while typing', async () => {
      render(<ReviewPage />)
      await userEvent.click(await screen.findByRole('button', { name: /1 tests/ }))
      await userEvent.keyboard('h')
      await userEvent.type(await screen.findByLabelText('Comment'), 'jxo')
      expect(posts()).toEqual([])
      expect(screen.getByLabelText('Comment')).toHaveValue('jxo')
    })
  })

  describe('when the review is done', () => {
    const judged = aReview().tests.map(test => ({ ...test, verdict: 'ok' as const }))
    const done = () => aReview({ tests: judged, points: aReview().points.map(point => ({ ...point, reviewed: true })) })

    it('closes a review finished on the page with what it went through', async () => {
      review = aReview({ tests: judged })
      render(<ReviewPage />)
      await screen.findByRole('article', { name: 'Changes b' })
      expect(screen.queryByRole('region', { name: 'Review done' })).not.toBeInTheDocument()

      review = done()
      await act(async () => lastSocket().push({ type: 'review', review, files }))
      const card = await screen.findByRole('region', { name: 'Review done' }, { timeout: 3000 })
      await waitFor(() => expect(card).toHaveTextContent(/points reviewed\s*2.*tests judged\s*1.*threads solved\s*0/), { timeout: 3000 })
    })

    it('shows a review already done when the page opens', async () => {
      review = done()
      render(<ReviewPage />)
      const card = await screen.findByRole('region', { name: 'Review done' })
      expect(card).toHaveTextContent(/points reviewed\s*2.*tests judged\s*1/)
    })

    it('takes the card back when a point is unchecked', async () => {
      review = done()
      render(<ReviewPage />)
      await screen.findByRole('region', { name: 'Review done' })
      review = aReview({ tests: judged })
      await act(async () => lastSocket().push({ type: 'review', review, files }))
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Review done' })).not.toBeInTheDocument())
    })
  })

  it('says whether the review updates live', async () => {
    render(<ReviewPage />)
    await screen.findByText('Connecting…')
    await act(async () => lastSocket().open())
    expect(screen.getByText('Live')).toHaveAttribute('title', 'Live updates on.')
    await act(async () => lastSocket().drop())
    expect(screen.getByText('Reconnecting…')).toHaveAttribute('title', expect.stringContaining('may be out of date'))
  })

  it('shows what Claude is doing in the header, or that it is idle', async () => {
    render(<ReviewPage />)
    expect(await screen.findByText('Claude is idle')).toBeInTheDocument()
    await act(async () => lastSocket().push({ type: 'activity', activity: { text: 'Running pnpm check', at } }))
    expect(screen.getByText('Running pnpm check')).toBeInTheDocument()
    await act(async () => lastSocket().push({ type: 'activity', activity: null }))
    expect(screen.getByText('Claude is idle')).toBeInTheDocument()
  })
})
