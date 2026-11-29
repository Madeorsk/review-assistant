import { describe, expect, it } from 'vitest'
import { threadBadges } from './thread-view.tsx'

const thread = {
  id: 't',
  anchor: { file: 'a.ts', range: { start: 1, end: 2 }, snippet: 'x' },
  kind: 'live' as const,
  status: 'open' as const,
  applyNow: false,
  autoApplied: false,
  messages: [],
}

describe('thread badges', () => {
  it('show kind and status', () => {
    expect(threadBadges(thread)).toBe('live · open')
  })

  it('add the apply now and auto-applied flags when set', () => {
    expect(threadBadges({ ...thread, applyNow: true })).toBe('live · open · apply now')
    expect(threadBadges({ ...thread, status: 'solved', autoApplied: true })).toBe('live · solved · auto-applied')
  })
})
