import { isAwaitingAgent, isReadyToFix, wakeUpPrompt, type Review } from '@review-assistant/core'

const MAX_REMEMBERED = 500

/**
 * What the agent must be woken for and has not been yet, with the prompt to submit.
 * Each item has a key: the last user message of a thread awaiting an answer, a thread ready to fix at its last message.
 * Batched drafts never wake the agent; submitting their batch turns them into threads awaiting an answer.
 * `undefined` when nothing new needs the agent.
 */
export const wakeUp = (review: Review, dispatched: readonly string[]) => {
  const seen = new Set(dispatched)
  const awaiting = review.threads.filter(thread => isAwaitingAgent(thread) && !seen.has(`message:${thread.messages.at(-1)!.id}`))
  const fixKey = (thread: Review['threads'][number]) => `fix:${thread.id}:${thread.messages.at(-1)?.id ?? ''}`
  const readyToFix = review.threads.filter(thread => isReadyToFix(thread) && !seen.has(fixKey(thread)))
  if (!awaiting.length && !readyToFix.length) return undefined

  const keys = [...awaiting.map(thread => `message:${thread.messages.at(-1)!.id}`), ...readyToFix.map(fixKey)]
  return { prompt: wakeUpPrompt({ awaiting, readyToFix }), keys }
}

/** Adds keys to the dispatched list, keeping only the most recent ones. */
export const remember = (dispatched: readonly string[], keys: readonly string[]) => [...dispatched, ...keys].slice(-MAX_REMEMBERED)
