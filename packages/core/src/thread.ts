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

/** Refuses a solved thread, and a draft the agent cannot see yet. */
const assertSent = (thread: Thread) => {
  assertOpen(thread)
  if (thread.status === 'draft') throw new ThreadTransitionError(thread.id, 'a draft waits for its batch to be submitted')
}

const append = (thread: Thread, author: Message['author'], message: NewMessage) => ({
  ...thread,
  messages: [...thread.messages, { ...message, author }],
})

/**
 * Starts a thread from the user's first message: open for a live comment, a draft for a batched one, sent with its batch.
 * `applyNow` is refused on batched threads.
 */
export const openThread = (input: { id: string; anchor: Anchor; kind: Thread['kind']; applyNow?: boolean; message: NewMessage }) => {
  const applyNow = input.applyNow ?? false
  if (applyNow && input.kind === 'batched') throw new ThreadTransitionError(input.id, 'apply now is for live threads only')
  const status = input.kind === 'batched' ? 'draft' : 'open'
  const thread: Thread = { id: input.id, anchor: input.anchor, kind: input.kind, status, applyNow, autoApplied: false, messages: [] }
  return append(thread, 'user', input.message)
}

/**
 * Appends a user message. The status is kept: a draft stays a draft, a validated proposal stays validated.
 * On a solved thread it reopens it, open and without apply now, so the agent answers before any fix.
 */
export const addUserMessage = (thread: Thread, message: NewMessage) => {
  const next = append(thread, 'user', message)
  return thread.status === 'solved' ? { ...next, status: 'open' as const, applyNow: false } : next
}

/** Appends an agent answer or question, without changing the status. Refused on a draft. */
export const addAgentMessage = (thread: Thread, message: NewMessage) => {
  assertSent(thread)
  return append(thread, 'agent', message)
}

/** Appends the agent's proposed fix. Replaces any earlier proposal, validated or not. Refused on a draft. */
export const propose = (thread: Thread, message: NewMessage) => {
  assertSent(thread)
  return { ...append(thread, 'agent', message), status: 'proposed' as const }
}

/** The user accepts the current proposal. Only a proposed thread can be validated. */
export const validate = (thread: Thread) => {
  assertOpen(thread)
  if (thread.status !== 'proposed') throw new ThreadTransitionError(thread.id, `cannot validate a ${thread.status} thread`)
  return { ...thread, status: 'validated' as const }
}

/** The agent withdraws a proposal, validated or not, to discuss further. Refused on a draft. */
export const reopen = (thread: Thread, message?: NewMessage) => {
  assertSent(thread)
  const next = message ? append(thread, 'agent', message) : thread
  return { ...next, status: 'open' as const }
}

/** Sets whether the thread is fixed without waiting for validation. Refused on a draft. */
export const setApplyNow = (thread: Thread, applyNow: boolean) => {
  assertOpen(thread)
  if (applyNow && thread.status === 'draft') throw new ThreadTransitionError(thread.id, 'a draft waits for its batch to be submitted')
  return { ...thread, applyNow }
}

/** Closes the thread, after a fix or as an answered question; the user may also drop a draft this way. Use `agentSolve` for the agent. */
export const solve = (thread: Thread, message?: NewMessage & { author: Message['author'] }) => {
  assertOpen(thread)
  const next = message ? append(thread, message.author, message) : thread
  return { ...next, status: 'solved' as const }
}

/** The agent solves the thread, after a fix or as an answered question. Refused on a draft. */
export const agentSolve = (thread: Thread, message?: NewMessage) => {
  assertSent(thread)
  return solve(thread, message && { ...message, author: 'agent' })
}

/** The agent applied a trivial fix without validation. Solves it, flagged auto-applied. Refused on a draft. */
export const autoApply = (thread: Thread, message: NewMessage) => {
  assertSent(thread)
  return { ...append(thread, 'agent', message), status: 'solved' as const, autoApplied: true }
}

/** The user spoke last on a thread the agent can see and that is not solved. */
export const isAwaitingAgent = (thread: Thread) => thread.status !== 'solved' && thread.status !== 'draft' && thread.messages.at(-1)?.author === 'user'

/** A thread the agent may fix now: validated, or flagged apply now. */
export const isReadyToFix = (thread: Thread) => thread.status === 'validated' || (thread.applyNow && thread.status !== 'solved' && thread.status !== 'draft')

/** What the agent has to do on the thread now: apply its fix, answer its last message, or nothing. A fix comes first. */
export const agentTask = (thread: Thread) => (isReadyToFix(thread) ? 'fixing' : isAwaitingAgent(thread) ? 'answering' : undefined)

/** A batched comment not sent yet: the next batch submission sends it. */
export const isDraft = (thread: Thread) => thread.status === 'draft'

/** Replaces one thread of the review with `change(thread)`. Throws `ThreadNotFoundError`. */
export const changeThread = (review: Review, threadId: string, change: (thread: Thread) => Thread) => {
  const index = review.threads.findIndex(thread => thread.id === threadId)
  if (index === -1) throw new ThreadNotFoundError(threadId)
  return { ...review, threads: review.threads.with(index, change(review.threads[index])) }
}
