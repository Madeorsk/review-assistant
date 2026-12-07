import type { Review, ReviewPoint, TestEntry, Thread } from '../review.ts'

export const aReviewPoint = (overrides: Partial<ReviewPoint> = {}) => ({
  id: 'point-1',
  rank: 1,
  title: 'Sessions expire',
  explanation: 'Expired tokens are rejected before any lookup.',
  items: [{ kind: 'code', title: 'Chunk title', file: 'src/auth.ts', range: { start: 10, end: 20 }, note: 'Checks session tokens' }],
  reviewed: false,
  ...overrides,
} satisfies ReviewPoint)

export const aTest = (overrides: Partial<TestEntry> = {}) => ({
  id: 'test-1',
  file: 'src/auth.test.ts',
  range: { start: 5, end: 12 },
  title: 'rejects expired tokens',
  verdict: 'none',
  ...overrides,
} satisfies TestEntry)

export const aThread = (overrides: Partial<Thread> = {}) => ({
  id: 'thread-1',
  anchor: { file: 'src/auth.ts', range: { start: 12, end: 14 }, snippet: 'if (token.exp < now) {' },
  kind: 'live',
  status: 'open',
  applyNow: false,
  autoApplied: false,
  messages: [{ id: 'msg-1', author: 'user', text: 'Why not use a clock?', at: '2026-11-28T10:00:00.000Z' }],
  ...overrides,
} satisfies Thread)

export const aReview = (overrides: Partial<Review> = {}) => ({
  branch: 'feat/login',
  base: 'abc123',
  head: 'def456',
  points: [aReviewPoint()],
  tests: [aTest()],
  nonCriticalFiles: ['README.md'],
  threads: [aThread()],
  batches: [],
  revision: 0,
  ...overrides,
} satisfies Review)
