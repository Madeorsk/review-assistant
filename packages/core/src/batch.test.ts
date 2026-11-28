import { describe, expect, it } from 'vitest'
import { batchableThreads, EmptyBatchError, pendingBatches, submitBatch } from './batch.ts'
import { aReview, aThread } from './testing/fixtures.ts'

const at = '2026-11-28T12:00:00.000Z'

describe('batch submission', () => {
  it('collects every validated batched thread into one batch', () => {
    const review = aReview({
      threads: [
        aThread({ id: 'a', kind: 'batched', status: 'validated' }),
        aThread({ id: 'b', kind: 'batched', status: 'validated' }),
      ],
    })
    const { review: submitted, batch } = submitBatch(review, { id: 'batch-1', at })
    expect(batch).toEqual({ id: 'batch-1', threadIds: ['a', 'b'], submittedAt: at })
    expect(submitted.batches).toEqual([batch])
  })

  it('leaves out and does not touch unvalidated batched threads and live threads', () => {
    const threads = [
      aThread({ id: 'open', kind: 'batched', status: 'open' }),
      aThread({ id: 'proposed', kind: 'batched', status: 'proposed' }),
      aThread({ id: 'live', kind: 'live', status: 'validated' }),
      aThread({ id: 'ok', kind: 'batched', status: 'validated' }),
    ]
    const { review, batch } = submitBatch(aReview({ threads }), { id: 'batch-1', at })
    expect(batch.threadIds).toEqual(['ok'])
    expect(review.threads).toEqual(threads)
  })

  it('refuses a submission with nothing validated', () => {
    const review = aReview({ threads: [aThread({ kind: 'batched', status: 'proposed' })] })
    expect(() => submitBatch(review, { id: 'batch-1', at })).toThrow(EmptyBatchError)
  })

  it('does not resubmit threads already in a pending batch', () => {
    const first = submitBatch(aReview({ threads: [aThread({ id: 'a', kind: 'batched', status: 'validated' })] }), { id: 'batch-1', at })
    expect(batchableThreads(first.review)).toEqual([])
    expect(() => submitBatch(first.review, { id: 'batch-2', at })).toThrow(EmptyBatchError)
  })

  it('keeps a batch pending until all its threads are solved', () => {
    const threads = [aThread({ id: 'a', kind: 'batched', status: 'validated' }), aThread({ id: 'b', kind: 'batched', status: 'validated' })]
    const { review } = submitBatch(aReview({ threads }), { id: 'batch-1', at })
    expect(pendingBatches(review).map(b => b.id)).toEqual(['batch-1'])

    const halfDone = { ...review, threads: [{ ...threads[0], status: 'solved' as const }, threads[1]] }
    expect(pendingBatches(halfDone).map(b => b.id)).toEqual(['batch-1'])

    const done = { ...review, threads: threads.map(t => ({ ...t, status: 'solved' as const })) }
    expect(pendingBatches(done)).toEqual([])
  })
})
