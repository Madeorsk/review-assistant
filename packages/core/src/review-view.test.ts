import { describe, expect, it } from 'vitest'
import { parseDiff } from './diff.ts'
import type { Review } from './review.ts'
import { anchorLabel, chunkLines, focusTarget, isReviewDone, isUnchangedChunk, linesFor, otherFiles, progress, rankedPoints, snippetOf, threadsFor } from './review-view.ts'

const review: Review = {
  branch: 'feat/x',
  base: 'b',
  head: 'h',
  points: [
    {
      id: 'p2',
      rank: 2,
      title: 'Second',
      explanation: 'e',
      items: [{ kind: 'code', title: 'Chunk title', file: 'src/a.ts', range: { start: 20, end: 22 }, note: 'second' }],
      reviewed: true,
    },
    {
      id: 'p1',
      rank: 1,
      title: 'Upper',
      explanation: 'e',
      items: [
        { kind: 'code', title: 'Chunk title', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'first' },
        { kind: 'text', title: 'Why', markdown: 'Because.' },
        { kind: 'code', title: 'Chunk title', file: 'src/b.ts', range: { start: 7, end: 9 }, note: 'caller' },
      ],
      reviewed: false,
    },
  ],
  tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 5, end: 6 }, title: 'uppercases', summary: 'Pins case', verdict: 'challenged' }],
  nonCriticalFiles: ['README.md'],
  threads: [
    {
      id: 'in',
      anchor: { file: 'src/a.ts', range: { start: 2, end: 3 }, snippet: '' },
      kind: 'batched',
      status: 'draft',
      applyNow: false,
      autoApplied: false,
      messages: [],
    },
    {
      id: 'challenge',
      anchor: { testId: 't1' },
      kind: 'live',
      status: 'open',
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
  it('counts reviewed points and tests, and batched comments waiting to be sent', () => {
    expect(progress(review)).toEqual({ points: { done: 1, total: 2 }, tests: { done: 1, total: 1 }, batchable: 1 })
  })

  it.each([
    ['some point left', review, false],
    ['every point reviewed and every test ok', { ...review, points: review.points.map(point => ({ ...point, reviewed: true })), tests: review.tests.map(test => ({ ...test, verdict: 'ok' as const })) }, true],
    ['a challenged test', { ...review, points: review.points.map(point => ({ ...point, reviewed: true })) }, false],
    ['a test left to judge', { ...review, points: review.points.map(point => ({ ...point, reviewed: true })), tests: review.tests.map(test => ({ ...test, verdict: 'none' as const })) }, false],
    ['no point at all', { ...review, points: [], tests: [] }, false],
  ])('tells a review with %s done: %s', (_, candidate, done) => {
    expect(isReviewDone(candidate)).toBe(done)
  })

  it('lists changed files no point shows, without test files, with their line counts', () => {
    const changed = parseDiff(
      [
        ['src/a.ts', 'src/a.ts'],
        ['README.md', 'README.md'],
        ['src/c.ts', 'src/c.ts'],
        ['src/a.test.ts', 'src/a.test.ts'],
        ['src/d.spec.ts', 'src/d.spec.ts'],
        ['tests/helpers.ts', 'tests/helpers.ts'],
      ]
        .map(([from, to]) => [`diff --git a/${from} b/${to}`, `--- a/${from}`, `+++ b/${to}`, '@@ -1,2 +1,2 @@', ' same', '-old', '+new', '+added'].join('\n'))
        .join('\n'),
    )
    expect(otherFiles(review, changed)).toEqual([
      { path: 'README.md', status: 'modified', added: 2, deleted: 1, isNonCritical: true },
      { path: 'src/c.ts', status: 'modified', added: 2, deleted: 1, isNonCritical: false },
    ])
  })

  it('ranks review points', () => {
    expect(rankedPoints(review).map(p => p.id)).toEqual(['p1', 'p2'])
  })

  it('flags a chunk without added or deleted lines as unchanged', () => {
    expect(isUnchangedChunk(files, { file: 'src/a.ts', range: { start: 2, end: 2 } })).toBe(false)
    expect(isUnchangedChunk(files, { file: 'src/a.ts', range: { start: 3, end: 3 } })).toBe(true)
    expect(isUnchangedChunk(files, { file: 'src/a.ts', range: { start: 20, end: 22 } })).toBe(true)
    expect(isUnchangedChunk(files, { file: 'src/other.ts', range: { start: 1, end: 1 } })).toBe(true)
  })

  it('flags a chunk holding only a deletion as changed', () => {
    const deletion = parseDiff(['diff --git a/c.ts b/c.ts', '--- a/c.ts', '+++ b/c.ts', '@@ -1,3 +1,2 @@', ' one', '-two', ' three', ''].join('\n'))
    expect(isUnchangedChunk(deletion, { file: 'c.ts', range: { start: 2, end: 2 } })).toBe(false)
    expect(isUnchangedChunk(deletion, { file: 'c.ts', range: { start: 5, end: 6 } })).toBe(true)
  })

  it('resolves the focused entry, or nothing once it left the review', () => {
    expect(focusTarget(review, { kind: 'point', id: 'p1' })).toEqual({
      file: 'src/a.ts',
      range: { start: 2, end: 2 },
      title: '#1 Upper · first',
      reviewed: false,
    })
    expect(focusTarget(review, { kind: 'point', id: 'p1', item: 2 })).toMatchObject({ file: 'src/b.ts', range: { start: 7, end: 9 }, title: '#1 Upper · caller' })
    expect(focusTarget(review, { kind: 'point', id: 'p1', item: 1 })).toMatchObject({ file: 'src/a.ts', title: '#1 Upper · first' })
    expect(focusTarget(review, { kind: 'test', id: 't1' })).toMatchObject({ title: 'uppercases · Pins case', testId: 't1', verdict: 'challenged' })
    expect(focusTarget(review, { kind: 'file', id: 'README.md' })).toEqual({ file: 'README.md', title: 'README.md' })
    expect(focusTarget(review, { kind: 'point', id: 'gone' })).toBeUndefined()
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

  it('cuts a chunk to its own lines, keeping deletions before its lines', () => {
    const big = parseDiff(
      ['diff --git a/c.ts b/c.ts', '--- a/c.ts', '+++ b/c.ts', '@@ -1,5 +1,5 @@', ' one', ' two', '-three', '+THREE', ' four', ' five', ''].join('\n'),
    )
    expect(chunkLines(big, { file: 'c.ts', range: { start: 3, end: 4 } })).toEqual([
      { kind: 'delete', text: 'three' },
      { kind: 'add', text: 'THREE', line: 3 },
      { kind: 'context', text: 'four', line: 4 },
    ])
    expect(chunkLines(big, { file: 'c.ts', range: { start: 4, end: 5 } }).map(line => line.text)).toEqual(['four', 'five'])
  })

  it('keeps deletions ending a hunk with the chunk holding the line before them', () => {
    const tail = parseDiff(['diff --git a/c.ts b/c.ts', '--- a/c.ts', '+++ b/c.ts', '@@ -1,2 +1,1 @@', ' one', '-two', ''].join('\n'))
    expect(chunkLines(tail, { file: 'c.ts', range: { start: 1, end: 1 } }).map(line => line.text)).toEqual(['one', 'two'])
  })

  it('takes an unchanged chunk from the file text, without extra lines', () => {
    const text = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n')
    expect(chunkLines(files, { file: 'src/a.ts', range: { start: 9, end: 10 } }, text)).toEqual([
      { kind: 'context', text: 'line 9', line: 9 },
      { kind: 'context', text: 'line 10', line: 10 },
    ])
    expect(chunkLines(files, { file: 'src/a.ts', range: { start: 9, end: 10 } })).toEqual([])
  })

  it('lists the threads challenging the focused test', () => {
    const test = focusTarget(review, { kind: 'test', id: 't1' })!
    expect(threadsFor(review, test).map(t => t.id)).toEqual(['challenge'])
  })

  it('labels a line anchor by its range, a test anchor by the test title and an item anchor by the item title', () => {
    expect(anchorLabel(review, { file: 'src/a.ts', range: { start: 2, end: 3 }, snippet: '' })).toBe('src/a.ts:2-3')
    expect(anchorLabel(review, { testId: 't1' })).toBe('test: uppercases')
    expect(anchorLabel(review, { testId: 'gone' })).toBe('test: gone')
    expect(anchorLabel(review, { pointId: 'p1', item: 1, title: 'Why' })).toBe('item: Why')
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
