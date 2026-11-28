import type { CriticalPart, Review, TestEntry, Thread } from '../review.ts'

export const aCriticalPart = (overrides: Partial<CriticalPart> = {}) => ({
  id: 'part-1',
  file: 'src/auth.ts',
  range: { start: 10, end: 20 },
  rank: 1,
  reason: 'Checks session tokens',
  reviewed: false,
  ...overrides,
} satisfies CriticalPart)

export const aTest = (overrides: Partial<TestEntry> = {}) => ({
  id: 'test-1',
  file: 'src/auth.test.ts',
  range: { start: 5, end: 12 },
  title: 'rejects expired tokens',
  reviewed: false,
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
  criticalParts: [aCriticalPart()],
  tests: [aTest()],
  nonCriticalFiles: ['README.md'],
  threads: [aThread()],
  batches: [],
  revision: 0,
  ...overrides,
} satisfies Review)
