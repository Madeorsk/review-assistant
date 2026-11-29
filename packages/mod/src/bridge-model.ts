import { batchFixPrompt, isAwaitingAgent, isReadyToFix, pendingBatches, wakeUpPrompt, type Review } from '@review-assistant/core'

const MAX_REMEMBERED = 500

/**
 * What the agent must be woken for and has not been yet, with the prompt to submit.
 * Each item has a key: the last user message of a thread awaiting an answer, a thread ready to fix at its last message, a batch.
 * `undefined` when nothing new needs the agent.
 */
export const wakeUp = (review: Review, dispatched: readonly string[]) => {
  const seen = new Set(dispatched)
  const awaiting = review.threads.filter(thread => isAwaitingAgent(thread) && !seen.has(`message:${thread.messages.at(-1)!.id}`))
  const fixKey = (thread: Review['threads'][number]) => `fix:${thread.id}:${thread.messages.at(-1)?.id ?? ''}`
  const readyToFix = review.threads.filter(thread => isReadyToFix(thread) && !seen.has(fixKey(thread)))
  const batches = pendingBatches(review)
    .filter(batch => !seen.has(`batch:${batch.id}`))
    .map(batch => ({ ...batch, threads: review.threads.filter(thread => batch.threadIds.includes(thread.id) && thread.status !== 'solved') }))
  if (!awaiting.length && !readyToFix.length && !batches.length) return undefined

  const keys = [
    ...awaiting.map(thread => `message:${thread.messages.at(-1)!.id}`),
    ...readyToFix.map(fixKey),
    ...batches.map(batch => `batch:${batch.id}`),
  ]
  const prompt = [...(awaiting.length || readyToFix.length ? [wakeUpPrompt({ awaiting, readyToFix })] : []), ...batches.map(batchFixPrompt)].join('\n\n')
  return { prompt, keys }
}

/** Adds keys to the dispatched list, keeping only the most recent ones. */
export const remember = (dispatched: readonly string[], keys: readonly string[]) => [...dispatched, ...keys].slice(-MAX_REMEMBERED)
