import { submitBatch } from './batch.ts'
import type { GitReader } from './git.ts'
import {
  carryChecks,
  setChunkReviewed,
  setPointReviewed,
  setVisualsReviewed,
  UnknownEntryError,
  updateReviewPoints,
  updateTests,
  type Anchor,
  type LineRange,
  type Review,
  type ReviewPoint,
  type TestEntry,
  type Thread,
  type Verdict,
} from './review.ts'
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

type PointInput = Omit<ReviewPoint, 'id' | 'reviewed' | 'reviewedChunks' | 'visualsReviewed'>
type TestInput = Omit<TestEntry, 'id' | 'verdict'>

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/**
 * Every operation on the current branch's review, for the agent and for the user.
 * Each call re-reads the checked-out branch, then loads, changes and saves the review atomically per revision.
 */
export const createReviewService = ({ store, git, now, newId }: ServiceDeps) => {
  const message = (text: string) => ({ id: newId(), text, at: now() })

  const update = async (change: (review: Review) => Review) => store.update(await git.currentBranch(), change)

  const onThread = (threadId: string, change: (thread: Thread) => Thread) => update(review => threads.changeThread(review, threadId, change))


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
      : await store.save({ branch: diff.branch, base: diff.base, head: diff.head, points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 0 })
    const files = diff.files.map(file => ({ path: file.path, oldPath: file.oldPath, status: file.status, isBinary: file.isBinary }))
    return { review, files }
  }

  /**
   * Replaces the review points. A point with the title of an existing one keeps its id,
   * its chunks identical to checked ones stay checked, and unchanged visuals stay checked.
   */
  const setReviewPoints = (points: PointInput[]) =>
    update(review => ({
      ...review,
      points: points.map(point => {
        const kept = review.points.find(old => old.title === point.title)
        return carryChecks(kept, { ...point, id: kept?.id ?? newId() })
      }),
    }))

  const onPoint = (pointId: string, change: (point: ReviewPoint) => ReviewPoint) =>
    update(review => {
      if (!review.points.some(point => point.id === pointId)) throw new UnknownEntryError('review point', pointId)
      return { ...review, points: review.points.map(point => (point.id === pointId ? change(point) : point)) }
    })

  /** Replaces the tests. A test identical in file, range, title and summary to an existing one keeps its id and verdict. */
  const setTests = (tests: TestInput[]) =>
    update(review => ({
      ...review,
      tests: tests.map(test => {
        const kept = review.tests.find(
          old => old.file === test.file && sameRange(old.range, test.range) && old.title === test.title && old.summary === test.summary,
        )
        return { ...test, id: kept?.id ?? newId(), verdict: kept?.verdict ?? 'none' }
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

  /** Text of a repo-relative file at the review's base. Throws `ReviewNotFoundError` when the branch has no review. */
  const readFileAtBase = async (path: string) => {
    const review = await read()
    if (!review) throw new ReviewNotFoundError(await git.currentBranch())
    return git.showAt(review.base, path)
  }

  /** What the agent has to act on: threads awaiting an answer and threads ready to fix. Drafts stay hidden until their batch is submitted. */
  const agentQueue = async () => {
    const review = await read()
    if (!review) throw new ReviewNotFoundError(await git.currentBranch())
    return { awaiting: review.threads.filter(threads.isAwaitingAgent), readyToFix: review.threads.filter(threads.isReadyToFix) }
  }

  const agent = {
    reply: (threadId: string, text: string) => onThread(threadId, thread => threads.addAgentMessage(thread, message(text))),
    propose: (threadId: string, text: string) => onThread(threadId, thread => threads.propose(thread, message(text))),
    reopen: (threadId: string, text?: string) => onThread(threadId, thread => threads.reopen(thread, text ? message(text) : undefined)),
    solve: (threadId: string, text?: string) => onThread(threadId, thread => threads.agentSolve(thread, text ? message(text) : undefined)),
    autoApply: (threadId: string, text: string) => onThread(threadId, thread => threads.autoApply(thread, message(text))),
    updateReviewPoints: (changes: Parameters<typeof updateReviewPoints>[1]) => update(review => updateReviewPoints(review, changes)),
    updateTests: (changes: Parameters<typeof updateTests>[1]) => update(review => updateTests(review, changes)),
  }

  const findTest = (review: Review, testId: string) => {
    if (!review.tests.some(test => test.id === testId)) throw new UnknownEntryError('test', testId)
  }

  const withVerdict = (review: Review, testId: string, verdict: Verdict) => ({
    ...review,
    tests: review.tests.map(test => (test.id === testId ? { ...test, verdict } : test)),
  })

  type CommentInput = { kind: Thread['kind']; applyNow?: boolean; text: string }

  const openOn = async (anchor: Anchor, input: CommentInput, change: (review: Review) => Review = review => review) => {
    const id = newId()
    const review = await update(review => {
      const thread = threads.openThread({ id, anchor, kind: input.kind, applyNow: input.applyNow, message: message(input.text) })
      return { ...change(review), threads: [...review.threads, thread] }
    })
    return { review, threadId: id }
  }

  const user = {
    /** Opens a thread on a line range, or on a test. Returns the review and the new thread id. */
    comment: (input: CommentInput & { anchor: Anchor }) =>
      openOn(input.anchor, input, review => ('testId' in input.anchor ? (findTest(review, input.anchor.testId), review) : review)),
    /** Marks a test challenged and opens a thread on it. Returns the review and the new thread id. */
    challenge: (testId: string, input: CommentInput) =>
      openOn({ testId }, input, review => {
        findTest(review, testId)
        return withVerdict(review, testId, 'challenged')
      }),
    /** Sets a test's verdict to `ok`, or back to `none`. */
    setVerdict: (testId: string, verdict: Exclude<Verdict, 'challenged'>) =>
      update(review => {
        findTest(review, testId)
        return withVerdict(review, testId, verdict)
      }),
    reply: (threadId: string, text: string) => onThread(threadId, thread => threads.addUserMessage(thread, message(text))),
    validate: (threadId: string) => onThread(threadId, threads.validate),
    setApplyNow: (threadId: string, applyNow: boolean) => onThread(threadId, thread => threads.setApplyNow(thread, applyNow)),
    solve: (threadId: string, text?: string) =>
      onThread(threadId, thread => threads.solve(thread, text ? { ...message(text), author: 'user' } : undefined)),
    /** Checks or unchecks a review point as reviewed. */
    setReviewed: (pointId: string, reviewed: boolean) => onPoint(pointId, point => setPointReviewed(point, reviewed)),
    /** Checks or unchecks one chunk of a point; the point is reviewed once all its items are. */
    setChunkReviewed: (pointId: string, chunk: number, reviewed: boolean) =>
      onPoint(pointId, point => {
        if (!point.chunks[chunk]) throw new UnknownEntryError('chunk', `${pointId}/${chunk}`)
        return setChunkReviewed(point, chunk, reviewed)
      }),
    /** Checks or unchecks the diagram and walkthrough of a point. */
    setVisualsReviewed: (pointId: string, reviewed: boolean) => onPoint(pointId, point => setVisualsReviewed(point, reviewed)),
    /** Sends every batched comment at once. Returns the review and the batch. */
    submitBatch: async () => {
      const id = newId()
      const review = await update(review => submitBatch(review, { id, at: now() }).review)
      return { review, batch: review.batches.find(batch => batch.id === id)! }
    },
  }

  return { read, readDiff, readFileAtHead, readFileAtBase, changedAt, start, setReviewPoints, setTests, setNonCriticalFiles, agentQueue, agent, user }
}

export type ReviewService = ReturnType<typeof createReviewService>
