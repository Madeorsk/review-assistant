import { describe, expect, it } from 'vitest'
import { batchableThreads, EmptyBatchError, submitBatch } from './batch.ts'
import { aReview, aThread } from './testing/fixtures.ts'
import { isAwaitingAgent } from './thread.ts'

const at = '2026-11-28T12:00:00.000Z'

describe('batch submission', () => {
  it('sends every draft at once: each opens for the agent, and the batch records them', () => {
    const review = aReview({ threads: [aThread({ id: 'a', kind: 'batched', status: 'draft' }), aThread({ id: 'b', kind: 'batched', status: 'draft' })] })
    const { review: submitted, batch } = submitBatch(review, { id: 'batch-1', at })
    expect(batch).toEqual({ id: 'batch-1', threadIds: ['a', 'b'], submittedAt: at })
    expect(submitted.batches).toEqual([batch])
    expect(submitted.threads.map(thread => thread.status)).toEqual(['open', 'open'])
    expect(submitted.threads.every(isAwaitingAgent)).toBe(true)
  })

  it('leaves threads already sent untouched', () => {
    const sent = [aThread({ id: 'live', kind: 'live', status: 'open' }), aThread({ id: 'earlier', kind: 'batched', status: 'proposed' })]
    const { review, batch } = submitBatch(aReview({ threads: [...sent, aThread({ id: 'new', kind: 'batched', status: 'draft' })] }), { id: 'batch-1', at })
    expect(batch.threadIds).toEqual(['new'])
    expect(review.threads.slice(0, 2)).toEqual(sent)
  })

  it('refuses a submission with no draft', () => {
    const review = aReview({ threads: [aThread({ kind: 'batched', status: 'open' })] })
    expect(() => submitBatch(review, { id: 'batch-1', at })).toThrow(EmptyBatchError)
  })

  it('counts only the drafts as batchable, so nothing is sent twice', () => {
    const first = submitBatch(aReview({ threads: [aThread({ id: 'a', kind: 'batched', status: 'draft' })] }), { id: 'batch-1', at })
    expect(batchableThreads(first.review)).toEqual([])
    expect(() => submitBatch(first.review, { id: 'batch-2', at })).toThrow(EmptyBatchError)
  })
})
