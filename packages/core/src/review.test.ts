import { describe, expect, it } from 'vitest'
import {
  carryChecks,
  InvalidReviewError,
  isChunkReviewed,
  parseReview,
  setChunkReviewed,
  setPointReviewed,
  setVisualsReviewed,
  UnknownEntryError,
  updateReviewPoints,
  updateTests,
} from './review.ts'
import { aReview, aReviewPoint, aTest, aThread } from './testing/fixtures.ts'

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

  it('accepts a point whose chunks span several files', () => {
    const chunks = [
      { title: 'Chunk title', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks the token' },
      { title: 'Chunk title', file: 'src/session.ts', range: { start: 3, end: 4 }, note: 'Calls the check' },
    ]
    expect(parseReview(aReview({ points: [aReviewPoint({ chunks })] })).points[0].chunks).toEqual(chunks)
  })

  it('accepts a point with a diagram and walkthrough steps', () => {
    const steps = [{ text: 'The token is checked', chunk: 0, lines: { start: 12, end: 14 }, nodes: ['check'], edges: ['call'] }]
    const parsed = parseReview(aReview({ points: [aReviewPoint({ diagram: '<svg viewBox="0 0 10 10"/>', steps })] })).points[0]
    expect(parsed).toMatchObject({ diagram: '<svg viewBox="0 0 10 10"/>', steps })
  })

  it('rejects a step on a missing chunk, or on lines outside its chunk', () => {
    expect(failingPath(aReview({ points: [aReviewPoint({ steps: [{ text: 't', chunk: 1, lines: { start: 12, end: 12 } }] })] }))).toBe('points.0.steps.0.chunk')
    expect(failingPath(aReview({ points: [aReviewPoint({ steps: [{ text: 't', chunk: 0, lines: { start: 18, end: 25 } }] })] }))).toBe('points.0.steps.0.lines')
  })

  it('titles each untitled chunk of an older document with its file name', () => {
    const untitled = { ...aReviewPoint(), chunks: [{ file: 'src/session/check.ts', range: { start: 1, end: 2 }, note: 'n' }] }
    expect(parseReview({ ...aReview(), points: [untitled] }).points[0].chunks[0].title).toBe('check.ts')
  })

  it('rejects a chunk with an empty title', () => {
    const chunk = { title: '', file: 'a.ts', range: { start: 1, end: 1 }, note: 'n' }
    expect(failingPath(aReview({ points: [aReviewPoint({ chunks: [chunk] })] }))).toBe('points.0.chunks.0.title')
  })

  it('rejects a point without chunks', () => {
    expect(failingPath(aReview({ points: [aReviewPoint({ chunks: [] })] }))).toBe('points.0.chunks')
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
        chunks: [{ title: 'auth.ts', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks session tokens' }],
        reviewedChunks: [0],
        visualsReviewed: true,
        reviewed: true,
      },
      {
        id: 'p2',
        rank: 2,
        title: 'src/db.ts',
        explanation: 'Opens the pool',
        chunks: [{ title: 'db.ts', file: 'src/db.ts', range: { start: 1, end: 2 }, note: 'Opens the pool' }],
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
  const chunk = { title: 'Chunk title', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks session tokens' }
  const other = { ...chunk, title: 'Other', range: { start: 30, end: 31 } }
  const review = aReview({
    points: [
      setPointReviewed(aReviewPoint({ id: 'a', chunks: [chunk, other] }), true),
      setPointReviewed(aReviewPoint({ id: 'b', chunks: [chunk], diagram: '<svg/>' }), true),
    ],
  })

  it('unchecks only the chunks a fix changed, and with them the point', () => {
    const chunks = [{ ...chunk, range: { start: 12, end: 22 } }, other]
    const [moved, untouched] = updateReviewPoints(review, [{ id: 'a', chunks }]).points
    expect(moved).toMatchObject({ chunks, reviewedChunks: [1], reviewed: false })
    expect(untouched.reviewed).toBe(true)
  })

  it('unchecks the visuals when the diagram changes', () => {
    const [, changed] = updateReviewPoints(review, [{ id: 'b', diagram: '<svg viewBox="0 0 1 1"/>' }]).points
    expect(changed).toMatchObject({ reviewedChunks: [0], visualsReviewed: false, reviewed: false })
  })

  it('keeps the check when only the title or explanation changes, or chunks are given unchanged', () => {
    const points = updateReviewPoints(review, [
      { id: 'a', title: 'Tokens expire', explanation: 'Reworded.' },
      { id: 'b', chunks: [{ ...chunk }] },
    ]).points
    expect(points).toMatchObject([{ title: 'Tokens expire', explanation: 'Reworded.', reviewed: true }, { reviewed: true }])
  })

  it('rejects an unknown point', () => {
    expect(() => updateReviewPoints(review, [{ id: 'nope', title: 'x' }])).toThrow(UnknownEntryError)
  })
})

describe('item checks', () => {
  const chunks = [
    { title: 'One', file: 'a.ts', range: { start: 1, end: 2 }, note: 'n' },
    { title: 'Two', file: 'a.ts', range: { start: 5, end: 6 }, note: 'n' },
  ]

  it('reviews a point once all its chunks are checked', () => {
    const point = aReviewPoint({ chunks })
    const half = setChunkReviewed(point, 0, true)
    expect(half).toMatchObject({ reviewedChunks: [0], reviewed: false })
    expect(isChunkReviewed(half, 0)).toBe(true)
    expect(setChunkReviewed(half, 1, true).reviewed).toBe(true)
    expect(setChunkReviewed(setChunkReviewed(half, 1, true), 0, false)).toMatchObject({ reviewedChunks: [1], reviewed: false })
  })

  it('needs the diagram and walkthrough checked too when the point has them', () => {
    const point = setChunkReviewed(setChunkReviewed(aReviewPoint({ chunks, diagram: '<svg/>' }), 0, true), 1, true)
    expect(point.reviewed).toBe(false)
    expect(setVisualsReviewed(point, true).reviewed).toBe(true)
  })

  it('checks or unchecks every item at once with the point', () => {
    const all = setPointReviewed(aReviewPoint({ chunks, steps: [{ text: 't', chunk: 0, lines: { start: 1, end: 1 } }] }), true)
    expect(all).toMatchObject({ reviewedChunks: [0, 1], visualsReviewed: true, reviewed: true })
    expect(setPointReviewed(all, false)).toMatchObject({ reviewedChunks: [], visualsReviewed: false, reviewed: false })
  })

  it('keeps the checks of identical chunks and unchanged visuals when a point is set again', () => {
    const previous = setPointReviewed(aReviewPoint({ chunks, diagram: '<svg/>' }), true)
    const next = carryChecks(previous, { ...previous, chunks: [chunks[1], { ...chunks[0], note: 'reworded' }] })
    expect(next).toMatchObject({ reviewedChunks: [0], visualsReviewed: true, reviewed: false })
    expect(carryChecks(previous, { ...previous, diagram: '<svg id="new"/>' })).toMatchObject({ visualsReviewed: false, reviewed: false })
  })

  it('gives each reviewed point of an older document all its items checked', () => {
    const { reviewedChunks: _, visualsReviewed: __, ...legacy } = aReviewPoint({ chunks, reviewed: true })
    expect(parseReview({ ...aReview(), points: [legacy] }).points[0]).toMatchObject({ reviewedChunks: [0, 1], reviewed: true })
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
