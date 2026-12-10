import { parseDiff, type Item, type Review, type ReviewPoint as Point } from '@review-assistant/core'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReviewPoint } from './ReviewPoint.tsx'

const TEXTS: Record<string, string> = {
  'src/a.ts': ['const a = 1', 'const b = 3', 'export { a, b }', 'const c = 4', 'const d = 5'].join('\n'),
  'src/b.ts': ['import { b } from "./a"', 'console.log(b)'].join('\n'),
}

const files = parseDiff(['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,3 @@', ' const a = 1', '-const b = 2', '+const b = 3', ' export { a, b }', ''].join('\n'))

const bump: Item = { kind: 'code', title: 'Bump b', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'New value' }
const log: Item = { kind: 'code', title: 'Log b', file: 'src/b.ts', range: { start: 2, end: 2 }, note: 'Logged here' }

const point: Point = {
  id: 'p1',
  rank: 1,
  title: 'b becomes 3',
  explanation: 'The constant b changes and its caller logs it.',
  items: [bump, log],
  reviewed: false,
}

const review: Review = { branch: 'feat/x', base: 'b', head: 'h', points: [point], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 1 }

let posts: { path: string; body: unknown }[]

beforeEach(() => {
  posts = []
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ path, body: JSON.parse(String(init.body)) })
    const file = new URL(path, 'http://x').searchParams.get('path')
    return new Response(JSON.stringify(file ? { text: TEXTS[file] } : { ok: true }), { status: 200 })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const show = (overrides: Partial<Parameters<typeof ReviewPoint>[0]> = {}) => {
  const act = vi.fn((action: () => Promise<unknown>) => void action())
  render(<ReviewPoint point={point} review={review} files={files} navigation={undefined} openInEditor={false} act={act} {...overrides} />)
  return { act }
}

const withItems = (items: Item[]) => ({ point: { ...point, items } })
const card = (index: number) => screen.getByRole('region', { name: new RegExp(`^Item ${index} of \\d+`) })
const codeLines = (element: HTMLElement) => [...element.querySelectorAll('.cm-line')].map(line => line.textContent)

describe('ReviewPoint', () => {
  it('shows the title, the explanation, then each item in order with its title, kind and note', () => {
    show()
    expect(screen.getByRole('heading', { name: '#1 b becomes 3' })).toBeInTheDocument()
    expect(screen.getByText('The constant b changes and its caller logs it.')).toBeInTheDocument()
    expect(within(card(1)).getByRole('heading', { name: 'Bump b' })).toBeInTheDocument()
    expect(within(card(1)).getByText('code')).toBeInTheDocument()
    expect(within(card(2)).getByRole('heading', { name: 'Log b' })).toBeInTheDocument()
    expect(within(card(1)).getByText('src/a.ts:2-2')).toBeInTheDocument()
    expect(within(card(1)).getByText('New value')).toBeInTheDocument()
    expect(card(1).compareDocumentPosition(card(2)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('limits each code item to its lines, with the git change', async () => {
    show()
    await waitFor(() => expect(codeLines(card(1))).toEqual(['const b = 3']))
    expect(within(card(1)).getByLabelText('Removed lines')).toHaveTextContent('const b = 2')
    await waitFor(() => expect(codeLines(card(2))).toEqual(['console.log(b)']))
  })

  it('flags a code item outside the changed lines as context', () => {
    show()
    expect(within(card(2)).getByText('context')).toBeInTheDocument()
    expect(within(card(1)).queryByText('context')).not.toBeInTheDocument()
  })

  it('shows a diagram, a repo image and Markdown text as items', () => {
    show(
      withItems([
        { kind: 'diagram', title: 'Who calls whom', svg: '<svg viewBox="0 0 1 1"><g id="a"/></svg>', note: 'a calls b' },
        { kind: 'image', title: 'Login screen', path: 'docs/login.png' },
        { kind: 'text', title: 'Before and after', markdown: '- **before**: 2\n- after: 3' },
      ]),
    )
    expect(within(card(1)).getByRole('figure', { name: 'Diagram' }).querySelector('#a')).not.toBeNull()
    expect(within(card(1)).getByText('a calls b')).toBeInTheDocument()
    expect(within(card(2)).getByRole('img', { name: 'Login screen' })).toHaveAttribute('src', '/api/image?path=docs%2Flogin.png')
    expect(within(card(3)).getAllByRole('listitem').map(item => item.textContent)).toEqual(['before: 2', 'after: 3'])
  })

  it('renders Markdown without scripts', () => {
    show(withItems([{ kind: 'text', title: 'T', markdown: 'Hi <img src=x onerror="alert(1)"><script>alert(2)</script>' }]))
    expect(card(1).querySelector('script')).toBeNull()
    expect(card(1).querySelector('img')?.getAttribute('onerror')).toBeNull()
  })

  it('checks the point as reviewed', async () => {
    show()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Reviewed' }))
    expect(posts).toEqual([{ path: '/api/reviewed', body: { id: 'p1', reviewed: true } }])
  })

  it('checks any item on its own, a checked item staying open', async () => {
    show({ point: { ...point, items: [bump, { kind: 'text', title: 'Why', markdown: 'Because.' }], reviewedItems: [1] } })
    expect(within(card(2)).getByRole('checkbox', { name: 'Item reviewed' })).toBeChecked()
    expect(within(card(2)).getByText('Because.')).toBeInTheDocument()

    await userEvent.click(within(card(1)).getByRole('checkbox', { name: 'Item reviewed' }))
    expect(posts).toEqual([{ path: '/api/reviewed', body: { id: 'p1', reviewed: true, item: 0 } }])
  })

  it('shows threads under the lines of the code item they are anchored in', async () => {
    const thread = {
      id: 'th1',
      anchor: { file: 'src/b.ts', range: { start: 2, end: 2 }, snippet: 'console.log(b)' },
      kind: 'live' as const,
      status: 'open' as const,
      applyNow: false,
      autoApplied: false,
      messages: [{ id: 'm1', author: 'user' as const, text: 'Why log?', at: '2026-11-28T10:00:00.000Z' }],
    }
    show({ review: { ...review, threads: [thread] } })
    expect(await within(card(2)).findByText('Why log?')).toBeInTheDocument()
    expect(within(card(1)).queryByText('Why log?')).not.toBeInTheDocument()
  })

  it('comments on a text, diagram or image item, its threads showing under it', async () => {
    const why: Item = { kind: 'text', title: 'Why', markdown: 'Because.' }
    const thread = {
      id: 'th1',
      anchor: { pointId: 'p1', item: 1, title: 'Why' },
      kind: 'live' as const,
      status: 'open' as const,
      applyNow: false,
      autoApplied: false,
      messages: [{ id: 'm1', author: 'user' as const, text: 'Too vague', at: '2026-11-28T10:00:00.000Z' }],
    }
    show({ ...withItems([bump, why]), review: { ...review, threads: [thread] } })
    expect(within(card(2)).getByText('Too vague')).toBeInTheDocument()

    await userEvent.click(within(card(2)).getByRole('button', { name: 'Comment' }))
    const composer = within(card(2)).getByRole('region', { name: 'Comment on item: Why' })
    await userEvent.type(within(composer).getByLabelText('Comment'), 'Say more')
    await userEvent.click(within(composer).getByRole('button', { name: 'Comment' }))
    await waitFor(() => expect(posts).toEqual([{ path: '/api/threads', body: { anchor: { pointId: 'p1', item: 1, title: 'Why' }, kind: 'live', applyNow: false, text: 'Say more' } }]))
  })

  it('stays open once reviewed: explanation and items still shown', () => {
    show({ point: { ...point, reviewed: true } })
    expect(screen.getByText('The constant b changes and its caller logs it.')).toBeInTheDocument()
    expect(card(1)).toBeInTheDocument()
  })

  it('fades when not focused, and focuses on press', async () => {
    const onFocus = vi.fn()
    show({ focused: false, onFocus })
    const article = screen.getByRole('article', { name: 'b becomes 3' })
    expect(article).not.toHaveAttribute('aria-current')
    expect(article).toHaveClass('opacity-35')
    await userEvent.click(screen.getByRole('heading', { name: '#1 b becomes 3' }))
    expect(onFocus).toHaveBeenLastCalledWith('p1', undefined)
  })

  it('focuses the pressed item, and the point again on a press on its header', async () => {
    const onFocus = vi.fn()
    show({ onFocus })
    await userEvent.click(within(card(2)).getByText('Logged here'))
    expect(onFocus).toHaveBeenLastCalledWith('p1', 1)
    await userEvent.click(screen.getByText('The constant b changes and its caller logs it.'))
    expect(onFocus).toHaveBeenLastCalledWith('p1', undefined)
  })

  it('floats the comment box over the code without moving any line, and closes it on Escape', async () => {
    show(withItems([{ ...bump, range: { start: 1, end: 5 } }]))
    const item = card(1)
    await waitFor(() => expect(item.querySelectorAll('.cm-line')).toHaveLength(5))
    const view = EditorView.findFromDOM(item.querySelector('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from, head: view.state.doc.line(2).to }, userEvent: 'select' }))

    const box = await within(item).findByLabelText('Comment')
    expect(item.querySelector('.cm-content')).not.toContainElement(box)
    expect(box.closest('.cm-tooltip')).not.toBeNull()
    const lines = [...item.querySelectorAll('.cm-line')]
    expect(lines[1].nextElementSibling).toBe(lines[2])

    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(within(item).queryByLabelText('Comment')).not.toBeInTheDocument())
  })

  describe('walkthrough item', () => {
    const svg = '<svg viewBox="0 0 10 10"><g id="value"><rect width="4" height="4"/></g><path id="log" d="M4 2 L9 2"/><g id="caller"><rect x="6" width="4" height="4"/></g></svg>'
    const steps = [
      { text: 'b now holds 3', item: 0, lines: { start: 2, end: 2 }, nodes: ['value'] },
      { text: 'the caller logs it', item: 1, lines: { start: 2, end: 2 }, nodes: ['caller'], edges: ['log'] },
    ]
    const walkthrough: Item = { kind: 'walkthrough', title: 'One run', svg, steps }
    const lit = () => [...document.querySelectorAll('.cm-step-line')].map(line => line.textContent)

    it('shows the code of the current step beside its diagram, lighting the step lines and its nodes and edges', async () => {
      show(withItems([bump, log, walkthrough]))
      await waitFor(() => expect(codeLines(card(3))).toEqual(['const b = 3']))
      expect(within(card(3)).getByText('src/a.ts:2-2')).toBeInTheDocument()
      expect(screen.getByText('2 steps')).toBeInTheDocument()
      expect(lit()).toEqual([])

      await userEvent.click(screen.getByRole('button', { name: 'Next step' }))
      expect(screen.getByText('b now holds 3')).toBeInTheDocument()
      await waitFor(() => expect(lit()).toEqual(['const b = 3']))
      expect(card(3).querySelector('.cm-step-line')).not.toBeNull()
      expect(within(card(3)).getByRole('figure', { name: 'Diagram' }).querySelector('#value')).toHaveAttribute('data-active')

      await userEvent.click(screen.getByRole('button', { name: 'Next step' }))
      expect(screen.getByText('Step 2/2')).toBeInTheDocument()
      await waitFor(() => expect(lit()).toEqual(['console.log(b)']))
      expect(within(card(3)).getByText('src/b.ts:2-2')).toBeInTheDocument()
      expect(within(card(3)).getByRole('figure', { name: 'Diagram' }).querySelector('#log')).toHaveAttribute('data-flow')
      expect(screen.getByRole('button', { name: 'Next step' })).toBeDisabled()

      await userEvent.click(screen.getByRole('button', { name: 'Previous step' }))
      expect(screen.getByText('b now holds 3')).toBeInTheDocument()
    })

    it('steps with the Right and Left arrows while focused', async () => {
      show(withItems([bump, log, walkthrough]))
      await userEvent.keyboard('{ArrowRight}{ArrowRight}')
      expect(screen.getByText('the caller logs it')).toBeInTheDocument()
      await userEvent.keyboard('{ArrowLeft}')
      expect(screen.getByText('b now holds 3')).toBeInTheDocument()
    })

    it('ignores the arrows when not focused', async () => {
      show({ ...withItems([bump, log, walkthrough]), focused: false, onFocus: () => undefined })
      await userEvent.keyboard('{ArrowRight}')
      expect(screen.getByText('2 steps')).toBeInTheDocument()
    })

    it('takes a comment naming the step played, or the whole walkthrough before any', async () => {
      show(withItems([bump, log, walkthrough]))
      const comment = async (text: string) => {
        await userEvent.click(within(card(3)).getByRole('button', { name: 'Comment' }))
        const composer = within(card(3)).getByRole('region', { name: /^Comment on item: One run/ })
        await userEvent.type(within(composer).getByLabelText('Comment'), text)
        await userEvent.click(within(composer).getByRole('button', { name: 'Comment' }))
      }
      await comment('Why this order?')
      await waitFor(() => expect(posts).toHaveLength(1))
      await userEvent.click(screen.getByRole('button', { name: 'Next step' }))
      await userEvent.click(screen.getByRole('button', { name: 'Next step' }))
      await comment('Where is it logged?')
      await waitFor(() =>
        expect(posts.map(post => (post.body as { anchor: unknown }).anchor)).toEqual([
          { pointId: 'p1', item: 2, title: 'One run' },
          { pointId: 'p1', item: 2, title: 'One run, step 2' },
        ]),
      )
    })

    it('plays the steps one after the other and stops on the last', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        show(withItems([bump, log, walkthrough]))
        fireEvent.click(screen.getByRole('button', { name: 'Play' }))
        await act(() => vi.advanceTimersByTimeAsync(10))
        expect(screen.getByText('b now holds 3')).toBeInTheDocument()
        await act(() => vi.advanceTimersByTimeAsync(3000))
        expect(screen.getByText('the caller logs it')).toBeInTheDocument()
        await act(() => vi.advanceTimersByTimeAsync(10))
        expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('offers to open a code item in the editor only when the server has one', () => {
    show({ openInEditor: true })
    expect(within(card(1)).getByRole('button', { name: 'Open in editor' })).toBeInTheDocument()
  })
})
