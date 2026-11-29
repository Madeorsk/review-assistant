import { describe, expect, it } from 'vitest'
import { parseDiff } from './diff.ts'
import type { Review } from './review.ts'
import { focusTarget, linesFor, progress, rankedParts, snippetOf, threadsFor } from './review-view.ts'

const review: Review = {
  branch: 'feat/x',
  base: 'b',
  head: 'h',
  criticalParts: [
    { id: 'p2', file: 'src/a.ts', range: { start: 20, end: 22 }, rank: 2, reason: 'second', reviewed: true },
    { id: 'p1', file: 'src/a.ts', range: { start: 2, end: 2 }, symbol: 'upper', rank: 1, reason: 'first', reviewed: false },
  ],
  tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 5, end: 6 }, title: 'uppercases', summary: 'Pins case', reviewed: false }],
  nonCriticalFiles: ['README.md'],
  threads: [
    {
      id: 'in',
      anchor: { file: 'src/a.ts', range: { start: 2, end: 3 }, snippet: '' },
      kind: 'batched',
      status: 'validated',
      applyNow: false,
      autoApplied: false,
      messages: [],
    },
    {
      id: 'out',
      anchor: { file: 'src/a.ts', range: { start: 30, end: 30 }, snippet: '' },
      kind: 'live',
      status: 'open',
      applyNow: false,
      autoApplied: false,
      messages: [],
    },
  ],
  batches: [],
  revision: 1,
}

const files = parseDiff(
  ['diff --git a/src/a.ts b/src/a.ts', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,3 +1,3 @@', ' one', '-two', '+TWO', ' three', ''].join('\n'),
)

describe('review view', () => {
  it('counts reviewed parts and tests, and batchable threads', () => {
    expect(progress(review)).toEqual({ parts: { done: 1, total: 2 }, tests: { done: 0, total: 1 }, batchable: 1 })
  })

  it('ranks critical parts', () => {
    expect(rankedParts(review).map(p => p.id)).toEqual(['p1', 'p2'])
  })

  it('resolves the focused entry, or nothing once it left the review', () => {
    expect(focusTarget(review, { kind: 'part', id: 'p1' })).toEqual({
      file: 'src/a.ts',
      range: { start: 2, end: 2 },
      title: '#1 upper · first',
      reviewed: false,
    })
    expect(focusTarget(review, { kind: 'test', id: 't1' })?.title).toBe('uppercases · Pins case')
    expect(focusTarget(review, { kind: 'file', id: 'README.md' })).toEqual({ file: 'README.md', title: 'README.md' })
    expect(focusTarget(review, { kind: 'part', id: 'gone' })).toBeUndefined()
  })

  it('shows the hunks meeting the range', () => {
    expect(linesFor(files, { file: 'src/a.ts', range: { start: 2, end: 2 }, title: '' }).map(l => l.text)).toEqual(['one', 'two', 'TWO', 'three'])
  })

  it('shows the range with context from the file when no hunk meets it', () => {
    const text = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')
    const lines = linesFor(files, { file: 'src/a.test.ts', range: { start: 5, end: 6 }, title: '' }, text)
    expect(lines.map(l => l.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    expect(lines[0]).toEqual({ kind: 'context', text: 'line 2', line: 2 })
  })

  it('lists threads anchored in the focused range only', () => {
    expect(threadsFor(review, { file: 'src/a.ts', range: { start: 2, end: 2 }, title: '' }).map(t => t.id)).toEqual(['in'])
    expect(threadsFor(review, { file: 'src/a.ts', title: '' }).map(t => t.id)).toEqual(['in', 'out'])
  })

  it('takes the snippet from the selected head-side lines', () => {
    const lines = linesFor(files, { file: 'src/a.ts', title: '' })
    expect(snippetOf(lines, { start: 1, end: 2 })).toBe('one\nTWO')
  })
})
