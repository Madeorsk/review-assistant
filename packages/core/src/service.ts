import { submitBatch, pendingBatches } from './batch.ts'
import type { GitReader } from './git.ts'
import { UnknownEntryError, updateCriticalParts, updateTests, type Anchor, type CriticalPart, type LineRange, type Review, type TestEntry, type Thread } from './review.ts'
import { ReviewNotFoundError, type ReviewStore } from './store.ts'
import * as threads from './thread.ts'

export type ServiceDeps = {
  store: ReviewStore
  git: GitReader
  /** Current time as an ISO 8601 string. */
  now: () => string
  /** A new unique id. */
  newId: () => string
}

type PartInput = Omit<CriticalPart, 'id' | 'reviewed'>
type TestInput = Omit<TestEntry, 'id' | 'reviewed'>

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/**
 * Every operation on the current branch's review, for the agent and for the user.
 * Each call re-reads the checked-out branch, then loads, changes and saves the review atomically per revision.
 */
export const createReviewService = ({ store, git, now, newId }: ServiceDeps) => {
  const message = (text: string) => ({ id: newId(), text, at: now() })

  const update = async (change: (review: Review) => Review) => store.update(await git.currentBranch(), change)

  const onThread = (threadId: string, change: (thread: Thread) => Thread) => update(review => threads.changeThread(review, threadId, change))

  const findThread = (review: Review, threadId: string) => review.threads.find(thread => thread.id === threadId)!

  /** The current branch's review, `undefined` when none was started. */
  const read = async () => store.load(await git.currentBranch())

  /**
   * Creates the branch's review, or moves an existing one to the current base and head, keeping its content.
   * Returns the review and the changed files of the branch diff.
   */
  const start = async (baseOverride?: string) => {
    const diff = await git.readBranchDiff(baseOverride)
    const existing = await store.load(diff.branch)
    const review = existing
      ? await store.save({ ...existing, base: diff.base, head: diff.head })
      : await store.save({ branch: diff.branch, base: diff.base, head: diff.head, criticalParts: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 0 })
    const files = diff.files.map(file => ({ path: file.path, oldPath: file.oldPath, status: file.status, isBinary: file.isBinary }))
    return { review, files }
  }

  /** Replaces the critical parts. A part identical in file, range and symbol to an existing one keeps its id and check. */
  const setCriticalParts = (parts: PartInput[]) =>
    update(review => ({
      ...review,
      criticalParts: parts.map(part => {
        const kept = review.criticalParts.find(old => old.file === part.file && sameRange(old.range, part.range) && old.symbol === part.symbol)
        return { ...part, id: kept?.id ?? newId(), reviewed: kept?.reviewed ?? false }
      }),
    }))

  /** Replaces the tests. A test identical in file, range, title and summary to an existing one keeps its id and check. */
  const setTests = (tests: TestInput[]) =>
    update(review => ({
      ...review,
      tests: tests.map(test => {
        const kept = review.tests.find(
          old => old.file === test.file && sameRange(old.range, test.range) && old.title === test.title && old.summary === test.summary,
        )
        return { ...test, id: kept?.id ?? newId(), reviewed: kept?.reviewed ?? false }
      }),
    }))

  const setNonCriticalFiles = (files: string[]) => update(review => ({ ...review, nonCriticalFiles: files }))

  /** Parsed diff from the review's base to HEAD. Throws `ReviewNotFoundError` when the branch has no review. */
  const readDiff = async () => {
    const review = await read()
    if (!review) throw new ReviewNotFoundError(await git.currentBranch())
    return git.diffFrom(review.base)
  }

  /** Modification time of the branch's review file, `undefined` when there is none. */
  const changedAt = async () => store.changedAt(await git.currentBranch())

  /** Text of a repo-relative file at HEAD. */
  const readFileAtHead = (path: string) => git.showAtHead(path)

  /** What the agent has to act on: threads awaiting an answer, live threads ready to fix, pending batches with their threads. */
  const agentQueue = async () => {
    const review = await read()
    if (!review) throw new ReviewNotFoundError(await git.currentBranch())
    return {
      awaiting: review.threads.filter(threads.isAwaitingAgent),
      readyToFix: review.threads.filter(threads.isReadyToFix),
      batches: pendingBatches(review).map(batch => ({
        ...batch,
        threads: batch.threadIds.map(id => findThread(review, id)).filter(thread => thread.status !== 'solved'),
      })),
    }
  }

  const agent = {
    reply: (threadId: string, text: string) => onThread(threadId, thread => threads.addAgentMessage(thread, message(text))),
    propose: (threadId: string, text: string) => onThread(threadId, thread => threads.propose(thread, message(text))),
    reopen: (threadId: string, text?: string) => onThread(threadId, thread => threads.reopen(thread, text ? message(text) : undefined)),
    solve: (threadId: string, text?: string) =>
      onThread(threadId, thread => threads.solve(thread, text ? { ...message(text), author: 'agent' } : undefined)),
    autoApply: (threadId: string, text: string) => onThread(threadId, thread => threads.autoApply(thread, message(text))),
    updateCriticalParts: (changes: Parameters<typeof updateCriticalParts>[1]) => update(review => updateCriticalParts(review, changes)),
    updateTests: (changes: Parameters<typeof updateTests>[1]) => update(review => updateTests(review, changes)),
  }

  const user = {
    /** Opens a thread on a line range. Returns the review and the new thread id. */
    comment: async (input: { anchor: Anchor; kind: Thread['kind']; applyNow?: boolean; text: string }) => {
      const id = newId()
      const review = await update(review => ({
        ...review,
        threads: [...review.threads, threads.openThread({ id, anchor: input.anchor, kind: input.kind, applyNow: input.applyNow, message: message(input.text) })],
      }))
      return { review, threadId: id }
    },
    reply: (threadId: string, text: string) => onThread(threadId, thread => threads.addUserMessage(thread, message(text))),
    validate: (threadId: string) => onThread(threadId, threads.validate),
    setApplyNow: (threadId: string, applyNow: boolean) => onThread(threadId, thread => threads.setApplyNow(thread, applyNow)),
    solve: (threadId: string, text?: string) =>
      onThread(threadId, thread => threads.solve(thread, text ? { ...message(text), author: 'user' } : undefined)),
    setReviewed: (target: { kind: 'part' | 'test'; id: string }, reviewed: boolean) =>
      update(review => {
        const list = target.kind === 'part' ? review.criticalParts : review.tests
        if (!list.some(entry => entry.id === target.id)) throw new UnknownEntryError(target.kind === 'part' ? 'critical part' : 'test', target.id)
        const mark = <Entry extends { id: string }>(entries: Entry[]) => entries.map(entry => (entry.id === target.id ? { ...entry, reviewed } : entry))
        return target.kind === 'part' ? { ...review, criticalParts: mark(review.criticalParts) } : { ...review, tests: mark(review.tests) }
      }),
    /** Submits every validated batched thread as one batch. Returns the review and the batch. */
    submitBatch: async () => {
      const id = newId()
      const review = await update(review => submitBatch(review, { id, at: now() }).review)
      return { review, batch: review.batches.find(batch => batch.id === id)! }
    },
  }

  return { read, readDiff, readFileAtHead, changedAt, start, setCriticalParts, setTests, setNonCriticalFiles, agentQueue, agent, user }
}

export type ReviewService = ReturnType<typeof createReviewService>
