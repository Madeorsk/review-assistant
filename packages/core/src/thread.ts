import type { Anchor, Message, Review, Thread } from './review.ts'

/** A message to append: its author is set by the transition that takes it. */
export type NewMessage = { id: string; text: string; at: string }

export class ThreadTransitionError extends Error {
  constructor(
    readonly threadId: string,
    readonly reason: string,
  ) {
    super(`Thread ${threadId}: ${reason}`)
    this.name = 'ThreadTransitionError'
  }
}

export class ThreadNotFoundError extends Error {
  constructor(readonly threadId: string) {
    super(`No thread ${threadId}`)
    this.name = 'ThreadNotFoundError'
  }
}

const assertOpen = (thread: Thread) => {
  if (thread.status === 'solved') throw new ThreadTransitionError(thread.id, 'solved threads are read-only')
}

const append = (thread: Thread, author: Message['author'], message: NewMessage) => ({
  ...thread,
  messages: [...thread.messages, { ...message, author }],
})

/** Starts a thread from the user's first message. `applyNow` is refused on batched threads. */
export const openThread = (input: { id: string; anchor: Anchor; kind: Thread['kind']; applyNow?: boolean; message: NewMessage }) => {
  const applyNow = input.applyNow ?? false
  if (applyNow && input.kind === 'batched') throw new ThreadTransitionError(input.id, 'apply now is for live threads only')
  const thread: Thread = { id: input.id, anchor: input.anchor, kind: input.kind, status: 'open', applyNow, autoApplied: false, messages: [] }
  return append(thread, 'user', input.message)
}

/** Appends a user message. The status is kept: a validated proposal stays validated. */
export const addUserMessage = (thread: Thread, message: NewMessage) => {
  assertOpen(thread)
  return append(thread, 'user', message)
}

/** Appends an agent answer or question, without changing the status. */
export const addAgentMessage = (thread: Thread, message: NewMessage) => {
  assertOpen(thread)
  return append(thread, 'agent', message)
}

/** Appends the agent's proposed fix. Replaces any earlier proposal, validated or not. */
export const propose = (thread: Thread, message: NewMessage) => {
  assertOpen(thread)
  return { ...append(thread, 'agent', message), status: 'proposed' as const }
}

/** The user accepts the current proposal. Only a proposed thread can be validated. */
export const validate = (thread: Thread) => {
  assertOpen(thread)
  if (thread.status !== 'proposed') throw new ThreadTransitionError(thread.id, `cannot validate a ${thread.status} thread`)
  return { ...thread, status: 'validated' as const }
}

/** The agent withdraws a proposal, validated or not, to discuss further. */
export const reopen = (thread: Thread, message?: NewMessage) => {
  assertOpen(thread)
  const next = message ? append(thread, 'agent', message) : thread
  return { ...next, status: 'open' as const }
}

/** Sets whether a live thread is fixed without waiting for validation. Refused on batched threads. */
export const setApplyNow = (thread: Thread, applyNow: boolean) => {
  assertOpen(thread)
  if (applyNow && thread.kind === 'batched') throw new ThreadTransitionError(thread.id, 'apply now is for live threads only')
  return { ...thread, applyNow }
}

/** Closes the thread, after a fix or as an answered question. Either side may solve. */
export const solve = (thread: Thread, message?: NewMessage & { author: Message['author'] }) => {
  assertOpen(thread)
  const next = message ? append(thread, message.author, message) : thread
  return { ...next, status: 'solved' as const }
}

/** The agent applied a trivial fix to a live thread without validation. Solves it, flagged auto-applied. */
export const autoApply = (thread: Thread, message: NewMessage) => {
  assertOpen(thread)
  if (thread.kind !== 'live') throw new ThreadTransitionError(thread.id, 'only live threads can be auto-applied')
  return { ...append(thread, 'agent', message), status: 'solved' as const, autoApplied: true }
}

/** The user spoke last on a thread that is not solved. */
export const isAwaitingAgent = (thread: Thread) => thread.status !== 'solved' && thread.messages.at(-1)?.author === 'user'

/** A live thread the agent may fix now: validated, or flagged apply now. */
export const isReadyToFix = (thread: Thread) =>
  thread.kind === 'live' && (thread.status === 'validated' || (thread.applyNow && thread.status !== 'solved'))

/** A validated batched thread, fixed at the next batch submission. */
export const isWaitingForBatch = (thread: Thread) => thread.kind === 'batched' && thread.status === 'validated'

/** Replaces one thread of the review with `change(thread)`. Throws `ThreadNotFoundError`. */
export const changeThread = (review: Review, threadId: string, change: (thread: Thread) => Thread) => {
  const index = review.threads.findIndex(thread => thread.id === threadId)
  if (index === -1) throw new ThreadNotFoundError(threadId)
  return { ...review, threads: review.threads.with(index, change(review.threads[index])) }
}
