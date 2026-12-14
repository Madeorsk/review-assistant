import { submitBatch } from './batch.ts'
import { followDiff } from './follow.ts'
import type { GitReader } from './git.ts'
import {
  carryChecks,
  setItemReviewed,
  setPointReviewed,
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
import { SETTINGS_SCOPES, type SettingsScope, type SettingsStore } from './settings.ts'
import { ReviewNotFoundError, type ReviewStore } from './store.ts'
import * as threads from './thread.ts'

export type ServiceDeps = {
  store: ReviewStore
  settings: SettingsStore
  git: GitReader
  /** Current time as an ISO 8601 string. */
  now: () => string
  /** A new unique id. */
  newId: () => string
}

type PointInput = Omit<ReviewPoint, 'id' | 'reviewed' | 'reviewedItems'>
type TestInput = Omit<TestEntry, 'id' | 'verdict'>

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/**
 * Every operation on the current branch's review, for the agent and for the user.
 * Each call re-reads the checked-out branch, then loads, changes and saves the review atomically per revision.
 */
export const createReviewService = ({ store, settings: settingsStore, git, now, newId }: ServiceDeps) => {
  const message = (text: string) => ({ id: newId(), text, at: now() })

  /**
   * The review moved to the current HEAD, its line ranges carried through the commits since its head; see `followDiff`.
   * When git cannot diff from the old head, e.g. a pruned commit, only the head moves.
   */
  const followHead = async (review: Review) => {
    const head = await git.headCommit()
    if (review.head === head) return review
    const files = await git.diffBetween(review.head, head).catch(() => [])
    return followDiff(review, files, head)
  }

  const update = async (change: (review: Review) => Review) => store.update(await git.currentBranch(), async review => change(await followHead(review)))

  const onThread = (threadId: string, change: (thread: Thread) => Thread) => update(review => threads.changeThread(review, threadId, change))


  /** The current branch's review, `undefined` when none was started. Saves it first when HEAD moved since its head. */
  const read = async () => {
    const branch = await git.currentBranch()
    const review = await store.load(branch)
    if (!review || review.head === (await git.headCommit())) return review
    return store.update(branch, followHead)
  }

  /**
   * Creates the branch's review, or moves an existing one to the current base and head, keeping its content.
   * Returns the review and the changed files of the branch diff.
   */
  const start = async (baseOverride?: string) => {
    const diff = await git.readBranchDiff(baseOverride)
    const existing = await store.load(diff.branch)
    const review = existing
      ? await store.save({ ...(await followHead(existing)), base: diff.base, head: diff.head })
      : await store.save({ branch: diff.branch, base: diff.base, head: diff.head, points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 0 })
    const files = diff.files.map(file => ({ path: file.path, oldPath: file.oldPath, status: file.status, isBinary: file.isBinary }))
    return { review, files }
  }

  /**
   * Replaces the review points. A point with the title of an existing one keeps its id,
   * and its items identical to checked ones stay checked.
   */
  const setReviewPoints = (points: PointInput[]) =>
    update(review => ({
      ...review,
      points: points.map(point => {
        const kept = review.points.find(old => old.title === point.title)
        return carryChecks(kept, { ...point, id: kept?.id ?? newId() })
      }),
    }))

  /** Earlier versions of the review, newest first, each summed up by its point titles and its test and thread counts. */
  const history = async () =>
    (await store.loadHistory(await git.currentBranch()))
      .map(version => ({ revision: version.revision, points: version.points.map(point => point.title), tests: version.tests.length, threads: version.threads.length }))
      .reverse()

  /**
   * Puts back the review as it was at `revision`, one of `history()`, moved to the current HEAD.
   * Replaces everything saved since, the user's checks and threads included. Saved as a new revision, so it can be undone the same way.
   */
  const restore = async (revision: number) => {
    const branch = await git.currentBranch()
    const version = (await store.loadHistory(branch)).find(candidate => candidate.revision === revision)
    if (!version) throw new Error(`No revision ${revision} in the review history`)
    return store.update(branch, () => followHead(version))
  }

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

  /** Commit hash of HEAD. */
  const headCommit = () => git.headCommit()

  /** Absolute paths of the repo root and of its git folder. */
  const locations = async () => ({ root: await git.repoRoot(), gitDir: await git.gitDir() })

  /** Text of a repo-relative file at HEAD. */
  const readFileAtHead = (path: string) => git.showAtHead(path)

  /** Text of a repo-relative file at the review's base. Throws `ReviewNotFoundError` when the branch has no review. */
  const readFileAtBase = async (path: string) => {
    const review = await read()
    if (!review) throw new ReviewNotFoundError(await git.currentBranch())
    return git.showAt(review.base, path)
  }

  /** What the agent is doing right now, as the host recorded it from its tool calls. */
  const activity = {
    read: async () => store.loadActivity(await git.currentBranch()),
    changedAt: async () => store.activityChangedAt(await git.currentBranch()),
    /** Records `text` as the agent's activity, or clears it without. Does nothing on a branch without a review. */
    set: async (text?: string) => {
      const branch = await git.currentBranch()
      if ((await store.changedAt(branch)) === undefined) return
      await store.saveActivity(branch, text ? { text, at: now() } : null)
    },
  }

  /** The review settings of the checked-out branch, at the review, repo and user scopes. */
  const settings = {
    /** The history size in effect, and each scope's file with its settings, or the error reading it. */
    read: async () => {
      const branch = await git.currentBranch()
      const scopes = await Promise.all(
        SETTINGS_SCOPES.map(async scope => ({
          scope,
          path: (await settingsStore.pathOf(scope, branch)) ?? null,
          ...(await settingsStore.load(scope, branch).then(
            values => ({ settings: values }),
            (error: Error) => ({ error: error.message }),
          )),
        })),
      )
      return { historySize: await settingsStore.historySize(branch), scopes }
    },
    /** Merges `change` into the settings of `scope`; a `null` value removes the setting. */
    set: async (scope: SettingsScope, change: Parameters<SettingsStore['save']>[2]) => settingsStore.save(scope, await git.currentBranch(), change),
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

  const findCommentableItem = (review: Review, pointId: string, index: number) => {
    const point = review.points.find(candidate => candidate.id === pointId)
    if (!point) throw new UnknownEntryError('review point', pointId)
    const kind = point.items[index]?.kind
    if (kind === undefined || kind === 'code') throw new UnknownEntryError('item', `${pointId}/${index}`)
  }

  const findAnchor = (review: Review, anchor: Anchor) => {
    if ('testId' in anchor) findTest(review, anchor.testId)
    if ('pointId' in anchor) findCommentableItem(review, anchor.pointId, anchor.item)
    return review
  }

  const withVerdict =(review: Review, testId: string, verdict: Verdict) => ({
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
    /**
     * Opens a thread on a line range, a test, or a text, diagram or image item. Returns the review and the new thread id.
     * Throws `UnknownEntryError` for a missing test, point or item, or an item of another kind.
     */
    comment: (input: CommentInput & { anchor: Anchor }) => openOn(input.anchor, input, review => findAnchor(review, input.anchor)),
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
    /** Checks or unchecks one item of a point; the point is reviewed once all its items are. */
    setItemReviewed: (pointId: string, item: number, reviewed: boolean) =>
      onPoint(pointId, point => {
        if (!point.items[item]) throw new UnknownEntryError('item', `${pointId}/${item}`)
        return setItemReviewed(point, item, reviewed)
      }),
    /** Sends every batched comment at once. Returns the review and the batch. */
    submitBatch: async () => {
      const id = newId()
      const review = await update(review => submitBatch(review, { id, at: now() }).review)
      return { review, batch: review.batches.find(batch => batch.id === id)! }
    },
  }

  return { read, readDiff, headCommit, locations, readFileAtHead, readFileAtBase, changedAt, activity, start, setReviewPoints, history, restore, settings, setTests, setNonCriticalFiles, agentQueue, agent, user }
}

export type ReviewService = ReturnType<typeof createReviewService>
