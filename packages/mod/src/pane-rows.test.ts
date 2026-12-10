import { describe, expect, it } from 'vitest'
import { parseDiff, type Review } from '@review-assistant/core'
import { afterToggle, firstUnchecked, fit, isRowKey, keepInView, paneRows, previewWindow, wrapText } from './pane-rows.ts'

const code = (title: string, start: number) => ({ kind: 'code' as const, title, file: 'src/a.ts', range: { start, end: start }, note: 'n' })

const review = (overrides: Partial<Review> = {}): Review => ({
  branch: 'feat/x',
  base: 'b',
  head: 'h',
  points: [
    { id: 'p2', rank: 2, title: 'Second', explanation: 'e', items: [code('C', 9)], reviewed: false },
    {
      id: 'p1',
      rank: 1,
      title: 'First',
      explanation: 'e',
      items: [code('A', 2), { kind: 'walkthrough', title: 'Run', steps: [{ text: 's1', item: 0, lines: { start: 2, end: 2 } }] }],
      reviewed: false,
    },
  ],
  tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 1, end: 3 }, title: 'pins', verdict: 'none' }],
  nonCriticalFiles: ['README.md'],
  threads: [
    { id: 'on-a', anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'x' }, kind: 'live', status: 'open', applyNow: false, autoApplied: false, messages: [] },
    { id: 'on-test', anchor: { testId: 't1' }, kind: 'batched', status: 'open', applyNow: false, autoApplied: false, messages: [] },
    { id: 'elsewhere', anchor: { file: 'src/b.ts', range: { start: 1, end: 1 }, snippet: 'y' }, kind: 'live', status: 'open', applyNow: false, autoApplied: false, messages: [] },
  ],
  batches: [],
  revision: 1,
  ...overrides,
})

const changed = parseDiff(['diff --git a/README.md b/README.md', '--- a/README.md', '+++ b/README.md', '@@ -1,1 +1,1 @@', '-a', '+b', ''].join('\n'))

const rowsOf = (value: Review, files = changed) => paneRows(value, files)

const keys = (value: Review) => rowsOf(value).map(row => row.key)

describe('pane rows', () => {
  it('list points by rank with their items, steps and threads, then tests, other threads and non-critical files', () => {
    expect(keys(review())).toEqual([
      'point:p1',
      'item:p1:0',
      'thread:on-a',
      'item:p1:1',
      'step:p1:1:0',
      'point:p2',
      'item:p2:0',
      'test:t1',
      'thread:on-test',
      'thread:elsewhere',
      'files',
    ])
  })

  it('list the threads on a text item under it', () => {
    const value = review({
      points: [{ id: 'p1', rank: 1, title: 'First', explanation: 'e', items: [{ kind: 'text', title: 'Why', markdown: 'm' }, code('A', 2)], reviewed: false }],
      threads: [{ id: 'on-why', anchor: { pointId: 'p1', item: 0, title: 'Why' }, kind: 'live', status: 'open', applyNow: false, autoApplied: false, messages: [] }],
    })
    expect(keys(value).slice(0, 4)).toEqual(['point:p1', 'item:p1:0', 'thread:on-why', 'item:p1:1'])
  })

  it('leave the other files row out when every changed file is in the review', () => {
    expect(keys(review()).at(-1)).toBe('files')
    expect(rowsOf(review(), []).some(row => row.key === 'files')).toBe(false)
  })

  it('tell list rows from other controls', () => {
    expect(keys(review()).every(isRowKey)).toBe(true)
    expect(isRowKey('comment')).toBe(false)
    expect(isRowKey('composer:text')).toBe(false)
  })

  it('find the first item or test left to check', () => {
    const done = review({ points: review().points.map(point => ({ ...point, reviewedItems: point.items.map((_, index) => index) })) })
    expect(firstUnchecked(rowsOf(review()))).toBe('item:p1:0')
    expect(firstUnchecked(rowsOf(done))).toBe('test:t1')
    expect(firstUnchecked(rowsOf({ ...done, tests: [] }))).toBeUndefined()
  })

  it('send the cursor to the next unchecked row after a check, wrapping to the first', () => {
    const [p2, p1] = review().points
    const checked = review({ points: [p2, { ...p1, reviewedItems: [0] }] })
    expect(afterToggle(rowsOf(checked), 'item:p1:0')).toBe('item:p1:1')
    const tested = review({ tests: [{ ...review().tests[0], verdict: 'ok' }] })
    expect(afterToggle(rowsOf(tested), 'test:t1')).toBe('item:p1:0')
  })

  it('send the cursor one row down after an uncheck', () => {
    expect(afterToggle(rowsOf(review()), 'item:p1:0')).toBe('thread:on-a')
  })

  it('keep the cursor where it is once nothing is left to check', () => {
    const points = review().points.map(point => ({ ...point, reviewedItems: point.items.map((_, index) => index), reviewed: true }))
    const done = review({ points, tests: [{ ...review().tests[0], verdict: 'ok' }] })
    expect(afterToggle(rowsOf(done), 'test:t1')).toBe('test:t1')
  })
})

describe('list window', () => {
  it('stays put while the cursor moves inside it, away from its edges', () => {
    expect(keepInView(20, 25, 100, 10, 3)).toBe(20)
    expect(keepInView(20, 23, 100, 10, 3)).toBe(20)
    expect(keepInView(20, 26, 100, 10, 3)).toBe(20)
  })

  it('moves just enough to keep the margin around the cursor', () => {
    expect(keepInView(20, 27, 100, 10, 3)).toBe(21)
    expect(keepInView(20, 22, 100, 10, 3)).toBe(19)
    expect(keepInView(0, 60, 100, 10, 3)).toBe(54)
  })

  it('stays inside the list, a margin too wide for the window shrinking to fit', () => {
    expect(keepInView(0, 1, 100, 10, 3)).toBe(0)
    expect(keepInView(90, 99, 100, 10, 3)).toBe(90)
    expect(keepInView(0, 4, 5, 10, 3)).toBe(0)
    expect(keepInView(0, 5, 100, 3, 3)).toBe(4)
  })
})

describe('preview window', () => {
  const line = (id: string) => ({ id, rows: 1 })
  const md = (id: string, rows: number) => ({ id, rows, isMarkdown: true })
  const ids = (window: { blocks: { id: string }[] }) => window.blocks.map(block => block.id)

  it('shows the blocks that fit from the offset', () => {
    const blocks = ['a', 'b', 'c', 'd', 'e'].map(line)
    expect(ids(previewWindow(blocks, 1, 3, 2))).toEqual(['b', 'c', 'd'])
  })

  it('keeps spare rows free once Markdown is shown', () => {
    const blocks = [line('a'), md('m', 2), line('b'), line('c')]
    expect(ids(previewWindow(blocks, 0, 5, 2))).toEqual(['a', 'm'])
    expect(ids(previewWindow(blocks.map(({ id, rows }) => ({ id, rows })), 0, 5, 2))).toEqual(['a', 'm', 'b', 'c'])
  })

  it('stops scrolling once the last block shows, and always shows one block', () => {
    const blocks = ['a', 'b', 'c', 'd', 'e'].map(line)
    expect(previewWindow(blocks, 9, 3, 2)).toMatchObject({ offset: 2, lastOffset: 2 })
    expect(ids(previewWindow([md('tall', 10)], 0, 3, 2))).toEqual(['tall'])
    expect(previewWindow([], 4, 3, 2)).toMatchObject({ offset: 0, blocks: [] })
  })
})

describe('text fitting', () => {
  it('wraps between words, cutting a word longer than the width', () => {
    expect(wrapText('one two three', 7)).toEqual(['one two', 'three'])
    expect(wrapText('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
    expect(wrapText('a\n\nb', 5)).toEqual(['a', '', 'b'])
  })

  it('cuts a long text with an ellipsis', () => {
    expect(fit('abcdef', 4)).toBe('abc…')
    expect(fit('abc', 4)).toBe('abc')
  })
})
