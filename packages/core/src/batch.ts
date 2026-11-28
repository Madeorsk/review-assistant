import type { Review } from './review.ts'
import { isWaitingForBatch } from './thread.ts'

export class EmptyBatchError extends Error {
  constructor() {
    super('No validated batched thread to submit')
    this.name = 'EmptyBatchError'
  }
}

/** Batches with at least one thread not yet solved. */
export const pendingBatches = (review: Review) => {
  const solved = new Set(review.threads.filter(thread => thread.status === 'solved').map(thread => thread.id))
  return review.batches.filter(batch => batch.threadIds.some(id => !solved.has(id)))
}

/** Thread ids already part of a pending batch. */
const queuedThreadIds = (review: Review) => new Set(pendingBatches(review).flatMap(batch => batch.threadIds))

/** Validated batched threads not yet part of a pending batch: what the next submission takes. */
export const batchableThreads = (review: Review) => {
  const queued = queuedThreadIds(review)
  return review.threads.filter(thread => isWaitingForBatch(thread) && !queued.has(thread.id))
}

/**
 * Records a batch holding every batchable thread. Other threads are left as they are.
 * Throws `EmptyBatchError` when no thread is batchable.
 */
export const submitBatch = (review: Review, input: { id: string; at: string }) => {
  const threads = batchableThreads(review)
  if (threads.length === 0) throw new EmptyBatchError()
  const batch = { id: input.id, threadIds: threads.map(thread => thread.id), submittedAt: input.at }
  return { review: { ...review, batches: [...review.batches, batch] }, batch }
}
