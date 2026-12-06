import type { Review } from './review.ts'
import { isDraft } from './thread.ts'

export class EmptyBatchError extends Error {
  constructor() {
    super('No batched comment to submit')
    this.name = 'EmptyBatchError'
  }
}

/** Batched comments not sent yet: what the next submission sends. */
export const batchableThreads = (review: Review) => review.threads.filter(isDraft)

/**
 * Sends every batched comment at once: each draft opens for the agent, and the batch records which.
 * Throws `EmptyBatchError` when no comment waits.
 */
export const submitBatch = (review: Review, input: { id: string; at: string }) => {
  const threads = batchableThreads(review)
  if (threads.length === 0) throw new EmptyBatchError()
  const batch = { id: input.id, threadIds: threads.map(thread => thread.id), submittedAt: input.at }
  const sent = review.threads.map(thread => (isDraft(thread) ? { ...thread, status: 'open' as const } : thread))
  return { review: { ...review, threads: sent, batches: [...review.batches, batch] }, batch }
}
