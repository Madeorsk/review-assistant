import { describe, expect, it } from 'vitest'
import {
  carryChecks,
  checkPlainText,
  InvalidReviewError,
  isItemReviewed,
  parseReview,
  setItemReviewed,
  setPointReviewed,
  UnknownEntryError,
  updateReviewPoints,
  updateTests,
  type Item,
} from './review.ts'
import { aReview, aReviewPoint, aTest, aThread } from './testing/fixtures.ts'

const code: Item = { kind: 'code', title: 'Check', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks session tokens' }

const failingPath = (input: unknown) => {
  try {
    parseReview(input)
  } catch (error) {
    if (error instanceof InvalidReviewError) return error.path
    throw error
  }
  throw new Error('expected the review to be rejected')
}

describe('parseReview', () => {
  it('accepts a complete review', () => {
    const review = aReview()
    expect(parseReview(review)).toEqual(review)
  })

  it('accepts a point holding items of every kind', () => {
    const items: Item[] = [
      code,
      { kind: 'diagram', title: 'Who calls whom', svg: '<svg viewBox="0 0 10 10"/>', note: 'The check sits in the middle.' },
      { kind: 'image', title: 'Login screen', path: 'docs/login.png' },
      { kind: 'text', title: 'Before and after', markdown: '- before: no expiry\n- after: 1 hour' },
      { kind: 'walkthrough', title: 'A login', svg: '<svg/>', steps: [{ text: 'The token is checked', item: 0, lines: { start: 12, end: 14 }, nodes: ['check'] }] },
    ]
    expect(parseReview(aReview({ points: [aReviewPoint({ items })] })).points[0].items).toEqual(items)
  })

  it('rejects a walkthrough step on an item that is not code, or on lines outside it', () => {
    const walkthrough = (item: number, lines: { start: number; end: number }): Item => ({ kind: 'walkthrough', title: 'w', steps: [{ text: 't', item, lines }] })
    const text: Item = { kind: 'text', title: 't', markdown: 'm' }
    expect(failingPath(aReview({ points: [aReviewPoint({ items: [code, text, walkthrough(1, { start: 12, end: 12 })] })] }))).toBe('points.0.items.2.steps.0.item')
    expect(failingPath(aReview({ points: [aReviewPoint({ items: [code, walkthrough(0, { start: 18, end: 25 })] })] }))).toBe('points.0.items.1.steps.0.lines')
  })

  it('turns the chunks, diagram and steps of an older point into items, keeping its checks', () => {
    const { items: _, ...rest } = aReviewPoint()
    const chunk = { title: 'Check', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'n' }
    const legacy = { ...rest, chunks: [chunk], diagram: '<svg/>', steps: [{ text: 't', chunk: 0, lines: { start: 11, end: 11 } }], reviewedChunks: [0], visualsReviewed: true }
    expect(parseReview({ ...aReview(), points: [legacy] }).points[0]).toMatchObject({
      items: [
        { kind: 'code', ...chunk },
        { kind: 'walkthrough', title: 'Walkthrough', svg: '<svg/>', steps: [{ text: 't', item: 0, lines: { start: 11, end: 11 } }] },
      ],
      reviewedItems: [0, 1],
    })
  })

  it('titles each untitled chunk of an older document with its file name', () => {
    const { items: _, ...rest } = aReviewPoint()
    const untitled = { ...rest, chunks: [{ file: 'src/session/check.ts', range: { start: 1, end: 2 }, note: 'n' }] }
    expect(parseReview({ ...aReview(), points: [untitled] }).points[0].items[0].title).toBe('check.ts')
  })

  it('rejects an item with an empty title', () => {
    expect(failingPath(aReview({ points: [aReviewPoint({ items: [{ ...code, title: '' }] })] }))).toBe('points.0.items.0.title')
  })

  it('rejects a point without items', () => {
    expect(failingPath(aReview({ points: [aReviewPoint({ items: [] })] }))).toBe('points.0.items')
  })

  it('turns each critical part of an older document into a one-chunk point', () => {
    const { points: _, ...rest } = aReview()
    const legacy = {
      ...rest,
      criticalParts: [
        { id: 'p1', file: 'src/auth.ts', range: { start: 10, end: 20 }, symbol: 'verifyToken', rank: 1, reason: 'Checks session tokens', reviewed: true },
        { id: 'p2', file: 'src/db.ts', range: { start: 1, end: 2 }, rank: 2, reason: 'Opens the pool', reviewed: false },
      ],
    }
    expect(parseReview(legacy).points).toEqual([
      {
        id: 'p1',
        rank: 1,
        title: 'verifyToken',
        explanation: 'Checks session tokens',
        items: [{ kind: 'code', title: 'auth.ts', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks session tokens' }],
        reviewedItems: [0],
        reviewed: true,
      },
      {
        id: 'p2',
        rank: 2,
        title: 'src/db.ts',
        explanation: 'Opens the pool',
        items: [{ kind: 'code', title: 'db.ts', file: 'src/db.ts', range: { start: 1, end: 2 }, note: 'Opens the pool' }],
        reviewedItems: [],
        reviewed: false,
      },
    ])
  })

  it('accepts a test summary of 10 words', () => {
    const summary = 'one two three four five six seven eight nine ten'
    expect(parseReview(aReview({ tests: [aTest({ summary })] })).tests[0].summary).toBe(summary)
  })

  it('rejects a test summary longer than 10 words', () => {
    const summary = 'one two three four five six seven eight nine ten eleven'
    expect(failingPath(aReview({ tests: [aTest({ summary })] }))).toBe('tests.0.summary')
  })

  it('rejects a line range ending before it starts', () => {
    const thread = aThread({ anchor: { file: 'a.ts', range: { start: 5, end: 4 }, snippet: '' } })
    expect(failingPath(aReview({ threads: [thread] }))).toBe('threads.0.anchor.range.end')
  })

  it('rejects an unknown thread kind', () => {
    expect(failingPath(aReview({ threads: [{ ...aThread(), kind: 'urgent' as 'live' }] }))).toBe('threads.0.kind')
  })

  it('rejects a missing field with its path', () => {
    const { title: _, ...point } = aReviewPoint()
    expect(failingPath(aReview({ points: [point as never] }))).toBe('points.0.title')
  })

  it('accepts a thread anchored on a test', () => {
    const thread = aThread({ anchor: { testId: 'test-1' } })
    expect(parseReview(aReview({ threads: [thread] })).threads[0].anchor).toEqual({ testId: 'test-1' })
  })

  it('rejects an unknown test verdict', () => {
    expect(failingPath(aReview({ tests: [aTest({ verdict: 'maybe' as 'ok' })] }))).toBe('tests.0.verdict')
  })

  it('turns the reviewed check of an older test into a verdict', () => {
    const { verdict: _, ...test } = aTest()
    const legacy = { ...aReview(), tests: [{ ...test, id: 'a', reviewed: true }, { ...test, id: 'b', reviewed: false }] }
    expect(parseReview(legacy).tests.map(t => [t.id, t.verdict])).toEqual([
      ['a', 'ok'],
      ['b', 'none'],
    ])
  })

  it('names the root when the document is not an object', () => {
    expect(() => parseReview('nope')).toThrow('Invalid review at (root)')
  })
})

describe('updateReviewPoints', () => {
  const other: Item = { ...code, title: 'Other', range: { start: 30, end: 31 } }
  const diagram: Item = { kind: 'diagram', title: 'Flow', svg: '<svg/>' }
  const review = aReview({
    points: [
      setPointReviewed(aReviewPoint({ id: 'a', items: [code, other] }), true),
      setPointReviewed(aReviewPoint({ id: 'b', items: [code, diagram] }), true),
    ],
  })

  it('unchecks only the items a fix changed, and with them the point', () => {
    const items: Item[] = [{ ...code, range: { start: 12, end: 22 } }, other]
    const [moved, untouched] = updateReviewPoints(review, [{ id: 'a', items }]).points
    expect(moved).toMatchObject({ items, reviewedItems: [1], reviewed: false })
    expect(untouched.reviewed).toBe(true)
  })

  it('unchecks a diagram item whose SVG changes', () => {
    const [, changed] = updateReviewPoints(review, [{ id: 'b', items: [code, { ...diagram, svg: '<svg viewBox="0 0 1 1"/>' }] }]).points
    expect(changed).toMatchObject({ reviewedItems: [0], reviewed: false })
  })

  it('keeps the check when only the title or explanation changes, or items are given unchanged', () => {
    const points = updateReviewPoints(review, [
      { id: 'a', title: 'Tokens expire', explanation: 'Reworded.' },
      { id: 'b', items: [{ ...code }, { ...diagram }] },
    ]).points
    expect(points).toMatchObject([{ title: 'Tokens expire', explanation: 'Reworded.', reviewed: true }, { reviewed: true }])
  })

  it('rejects an unknown point', () => {
    expect(() => updateReviewPoints(review, [{ id: 'nope', title: 'x' }])).toThrow(UnknownEntryError)
  })
})

describe('item checks', () => {
  const items: Item[] = [code, { kind: 'text', title: 'Why', markdown: 'Because.' }]

  it('reviews a point once all its items are checked, whatever their kind', () => {
    const half = setItemReviewed(aReviewPoint({ items }), 0, true)
    expect(half).toMatchObject({ reviewedItems: [0], reviewed: false })
    expect(isItemReviewed(half, 0)).toBe(true)
    expect(setItemReviewed(half, 1, true).reviewed).toBe(true)
    expect(setItemReviewed(setItemReviewed(half, 1, true), 0, false)).toMatchObject({ reviewedItems: [1], reviewed: false })
  })

  it('checks or unchecks every item at once with the point', () => {
    const all = setPointReviewed(aReviewPoint({ items }), true)
    expect(all).toMatchObject({ reviewedItems: [0, 1], reviewed: true })
    expect(setPointReviewed(all, false)).toMatchObject({ reviewedItems: [], reviewed: false })
  })

  it('keeps the checks of identical items when a point is set again', () => {
    const previous = setPointReviewed(aReviewPoint({ items }), true)
    const next = carryChecks(previous, { ...previous, items: [items[1], { ...code, note: 'reworded' }] })
    expect(next).toMatchObject({ reviewedItems: [0], reviewed: false })
  })

  it('gives each reviewed point of an older document all its items checked', () => {
    const { items: _, reviewedItems: __, ...rest } = aReviewPoint({ reviewed: true })
    const legacy = { ...rest, chunks: [code, { ...code, title: 'Two' }].map(({ kind: ___, ...chunk }) => chunk) }
    expect(parseReview({ ...aReview(), points: [legacy] }).points[0]).toMatchObject({ reviewedItems: [0, 1], reviewed: true })
  })
})

describe('plain text', () => {
  const words = (count: number) => Array.from({ length: count }, () => 'word').join(' ')
  const failures = (point: Parameters<typeof checkPlainText>[0]) => {
    const issues: (string | number)[][] = []
    checkPlainText(point, { addIssue: (issue: { path?: (string | number)[] }) => issues.push(issue.path ?? []) } as never)
    return issues
  }

  it('refuses an explanation, note, step or text too long to read at a glance', () => {
    expect(
      failures({
        explanation: words(41),
        items: [
          { ...code, note: words(26) },
          { kind: 'text', title: 't', markdown: words(81) },
          { kind: 'walkthrough', title: 'w', steps: [{ text: words(26), item: 0, lines: { start: 10, end: 10 } }] },
        ],
      }),
    ).toEqual([['explanation'], ['items', 0, 'note'], ['items', 1, 'markdown'], ['items', 2, 'steps', 0, 'text']])
  })

  it('accepts short text', () => {
    expect(failures({ explanation: words(40), items: [{ ...code, note: words(25) }, { kind: 'text', title: 't', markdown: words(80) }] })).toEqual([])
  })
})

describe('updateTests', () => {
  const review = aReview({ tests: [aTest({ id: 'a', verdict: 'challenged' }), aTest({ id: 'b', verdict: 'ok' })] })

  it('resets the verdict of a test whose range, title or summary changes', () => {
    for (const change of [{ range: { start: 1, end: 3 } }, { title: 'rejects tokens expiring now' }, { summary: 'Pins expiry boundary' }]) {
      expect(updateTests(review, [{ id: 'a', ...change }]).tests.map(t => t.verdict)).toEqual(['none', 'ok'])
    }
  })

  it('keeps the verdict of a test given its current values', () => {
    const { range, title } = aTest()
    expect(updateTests(review, [{ id: 'a', range, title }]).tests.map(t => t.verdict)).toEqual(['challenged', 'ok'])
  })

  it('rejects an unknown test', () => {
    expect(() => updateTests(review, [{ id: 'nope', title: 'x' }])).toThrow(UnknownEntryError)
  })
})
