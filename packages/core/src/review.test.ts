import { describe, expect, it } from 'vitest'
import { InvalidReviewError, parseReview, UnknownEntryError, updateCriticalParts, updateTests } from './review.ts'
import { aCriticalPart, aReview, aTest, aThread } from './testing/fixtures.ts'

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

  it('accepts a critical part with a symbol name', () => {
    const review = aReview({ criticalParts: [aCriticalPart({ symbol: 'verifyToken' })] })
    expect(parseReview(review).criticalParts[0].symbol).toBe('verifyToken')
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
    const { reason: _, ...part } = aCriticalPart()
    expect(failingPath(aReview({ criticalParts: [part as never] }))).toBe('criticalParts.0.reason')
  })

  it('names the root when the document is not an object', () => {
    expect(() => parseReview('nope')).toThrow('Invalid review at (root)')
  })
})

describe('updateCriticalParts', () => {
  const review = aReview({
    criticalParts: [
      aCriticalPart({ id: 'moved', range: { start: 10, end: 20 }, reviewed: true }),
      aCriticalPart({ id: 'renamed', symbol: 'verify', reviewed: true }),
      aCriticalPart({ id: 'untouched', reviewed: true }),
    ],
  })

  it('unchecks a part whose range changes', () => {
    const [moved] = updateCriticalParts(review, [{ id: 'moved', range: { start: 12, end: 22 } }]).criticalParts
    expect(moved).toMatchObject({ range: { start: 12, end: 22 }, reviewed: false })
  })

  it('unchecks a part whose symbol changes', () => {
    const renamed = updateCriticalParts(review, [{ id: 'renamed', symbol: 'verifyToken' }]).criticalParts[1]
    expect(renamed).toMatchObject({ symbol: 'verifyToken', reviewed: false })
  })

  it('keeps the check of parts not touched, or given their current values', () => {
    const parts = updateCriticalParts(review, [{ id: 'moved', range: { start: 10, end: 20 } }]).criticalParts
    expect(parts.map(p => p.reviewed)).toEqual([true, true, true])
  })

  it('rejects an unknown part', () => {
    expect(() => updateCriticalParts(review, [{ id: 'nope', range: { start: 1, end: 1 } }])).toThrow(UnknownEntryError)
  })
})

describe('updateTests', () => {
  const review = aReview({ tests: [aTest({ id: 'a', reviewed: true }), aTest({ id: 'b', reviewed: true })] })

  it('unchecks a test whose range, title or summary changes', () => {
    for (const change of [{ range: { start: 1, end: 3 } }, { title: 'rejects tokens expiring now' }, { summary: 'Pins expiry boundary' }]) {
      expect(updateTests(review, [{ id: 'a', ...change }]).tests.map(t => t.reviewed)).toEqual([false, true])
    }
  })

  it('rejects an unknown test', () => {
    expect(() => updateTests(review, [{ id: 'nope', title: 'x' }])).toThrow(UnknownEntryError)
  })
})
