import { describe, expect, it } from 'vitest'
import type { Review, Thread } from '@review-assistant/core'
import { remember, wakeUp } from './bridge-model.ts'

const at = '2026-11-28T10:00:00.000Z'
const thread = (overrides: Partial<Thread>): Thread => ({
  id: 't',
  anchor: { file: 'a.ts', range: { start: 1, end: 1 }, snippet: '' },
  kind: 'live',
  status: 'open',
  applyNow: false,
  autoApplied: false,
  messages: [{ id: 'm1', author: 'user', text: 'why?', at }],
  ...overrides,
})
const review = (threads: Thread[], batches: Review['batches'] = []): Review => ({
  branch: 'feat/x',
  base: 'b',
  head: 'h',
  points: [],
  tests: [],
  nonCriticalFiles: [],
  threads,
  batches,
  revision: 1,
})

describe('wake-up', () => {
  it('wakes for a thread awaiting an answer, keyed by its last user message', () => {
    const found = wakeUp(review([thread({ id: 'q' })]), [])
    expect(found?.keys).toEqual(['message:m1'])
    expect(found?.prompt).toBe('Review: 1 thread to answer. Call list_agent_queue and follow its instructions.')
  })

  it('does not wake twice for the same message', () => {
    expect(wakeUp(review([thread({ id: 'q' })]), ['message:m1'])).toBeUndefined()
  })

  it('wakes again on a new user message', () => {
    const messages = [
      { id: 'm1', author: 'user' as const, text: 'why?', at },
      { id: 'm2', author: 'agent' as const, text: 'because', at },
      { id: 'm3', author: 'user' as const, text: 'ok, but?', at },
    ]
    expect(wakeUp(review([thread({ messages })]), ['message:m1'])?.keys).toEqual(['message:m3'])
  })

  it('wakes for a validated live thread ready to fix', () => {
    const validated = thread({ id: 'f', status: 'validated', messages: [{ id: 'p', author: 'agent', text: 'fix', at }] })
    const found = wakeUp(review([validated]), [])
    expect(found?.keys).toEqual(['fix:f:p'])
    expect(found?.prompt).toContain('1 fix to apply')
  })

  it('never wakes for a batched draft, and wakes once its batch sends it', () => {
    const draft = thread({ id: 'b1', kind: 'batched', status: 'draft' })
    expect(wakeUp(review([draft]), [])).toBeUndefined()
    const found = wakeUp(review([{ ...draft, status: 'open' }], [{ id: 'batch-1', threadIds: ['b1'], submittedAt: at }]), [])
    expect(found?.keys).toEqual(['message:m1'])
    expect(found?.prompt).toBe('Review: 1 thread to answer. Call list_agent_queue and follow its instructions.')
  })

  it('stays quiet when nothing needs the agent', () => {
    expect(wakeUp(review([thread({ messages: [{ id: 'a', author: 'agent', text: 'done', at }] })]), [])).toBeUndefined()
    expect(wakeUp(review([thread({ status: 'solved' })]), [])).toBeUndefined()
  })

  it('remembers the most recent 500 keys', () => {
    const many = Array.from({ length: 499 }, (_, i) => `k${i}`)
    expect(remember(many, ['a', 'b'])).toHaveLength(500)
    expect(remember(many, ['a', 'b']).at(-1)).toBe('b')
    expect(remember(many, ['a', 'b'])[0]).toBe('k1')
  })
})
