import { activityPath, type Activity } from './activity.ts'
import { InvalidReviewError, parseReview, type Review } from './review.ts'
import { DEFAULT_HISTORY_SIZE } from './settings.ts'

/** File access a host provides to core. Paths are relative to the reviewed repo root, or absolute. */
export type StoragePort = {
  /** Resolves the file's text, or `undefined` when it does not exist. */
  read: (path: string) => Promise<string | undefined>
  /** Replaces the file's content, creating parent directories as needed. */
  write: (path: string, text: string) => Promise<void>
  /** Resolves the file's modification time, or `undefined` when it does not exist. */
  stat: (path: string) => Promise<{ mtimeMs: number } | undefined>
}

const MAX_UPDATE_ATTEMPTS = 5

export class ReviewNotFoundError extends Error {
  constructor(readonly branch: string) {
    super(`No review for branch ${branch}`)
    this.name = 'ReviewNotFoundError'
  }
}

export class RevisionConflictError extends Error {
  constructor(
    readonly branch: string,
    readonly expected: number,
    readonly actual: number,
  ) {
    super(`Review for ${branch} is at revision ${actual}, expected ${expected}`)
    this.name = 'RevisionConflictError'
  }
}

/**
 * A storage port resolving relative paths against `root()`, called once on first use.
 * Absolute paths pass through.
 */
export const rootedStorage = (storage: StoragePort, root: () => Promise<string>): StoragePort => {
  let resolved: Promise<string> | undefined
  const resolve = async (path: string) => (path.startsWith('/') ? path : `${await (resolved ??= root())}/${path}`)
  return {
    read: async path => storage.read(await resolve(path)),
    write: async (path, text) => storage.write(await resolve(path), text),
    stat: async path => storage.stat(await resolve(path)),
  }
}

/** Repo-relative folder of the review files: reviews, their history, activity and settings. */
export const REVIEW_FOLDER = '.claude/code-review'

/** Path of a branch's review file. Slashes in the branch name become subdirectories. */
export const reviewPath = (branch: string) => `${REVIEW_FOLDER}/${branch}.json`

/** Path of a branch's review history, beside its review file. */
export const historyPath = (branch: string) => `.claude/code-review/${branch}.history`

/**
 * Reads and writes review documents, one JSON file per branch.
 *
 * Every save bumps `revision`. Saving a review whose `revision` is not the one on disk
 * throws `RevisionConflictError`, so a stale copy never overwrites a newer one.
 * The check and the write are not atomic: two writers within the same instant can still race.
 * Each save also adds the version it replaces to the branch's history, which keeps the last `historySize(branch)` of them,
 * `DEFAULT_HISTORY_SIZE` by default.
 */
export const createReviewStore = (storage: StoragePort, { historySize = async () => DEFAULT_HISTORY_SIZE }: { historySize?: (branch: string) => Promise<number> } = {}) => {
  const load = async (branch: string) => {
    const text = await storage.read(reviewPath(branch))
    if (text === undefined) return undefined
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new InvalidReviewError('', 'not valid JSON')
    }
    return parseReview(json)
  }

  /** Earlier versions of the branch's review, oldest first. Leaves out what it cannot read. */
  const loadHistory = async (branch: string) => {
    let versions: unknown
    try {
      versions = JSON.parse((await storage.read(historyPath(branch))) ?? '[]')
    } catch {
      return []
    }
    return (Array.isArray(versions) ? versions : []).flatMap(version => {
      try {
        return [parseReview(version)]
      } catch {
        return []
      }
    })
  }

  const save = async (review: Review) => {
    const onDisk = await load(review.branch)
    const actual = onDisk?.revision ?? 0
    if (actual !== review.revision) throw new RevisionConflictError(review.branch, review.revision, actual)
    const saved = parseReview({ ...review, revision: review.revision + 1 })
    if (onDisk) {
      const size = await historySize(review.branch)
      await storage.write(historyPath(review.branch), JSON.stringify(size ? [...(await loadHistory(review.branch)), onDisk].slice(-size) : []))
    }
    await storage.write(reviewPath(review.branch), `${JSON.stringify(saved, null, 2)}\n`)
    return saved
  }

  /**
   * Applies `change` to the branch's latest review and saves it.
   * On a concurrent write, reloads and applies `change` again, so `change` must be safe to rerun.
   * Throws `ReviewNotFoundError` when the branch has no review.
   */
  const update = async (branch: string, change: (review: Review) => Review | Promise<Review>) => {
    for (let attempt = 1; ; attempt++) {
      const current = await load(branch)
      if (!current) throw new ReviewNotFoundError(branch)
      try {
        return await save({ ...(await change(current)), revision: current.revision })
      } catch (error) {
        if (!(error instanceof RevisionConflictError) || attempt >= MAX_UPDATE_ATTEMPTS) throw error
      }
    }
  }

  /** Modification time of the branch's review file, `undefined` when there is none. */
  const changedAt = async (branch: string) => (await storage.stat(reviewPath(branch)))?.mtimeMs

  /** The branch's recorded activity, `undefined` when none is, or when its file holds anything else. */
  const loadActivity = async (branch: string) => {
    const text = await storage.read(activityPath(branch))
    try {
      const activity = JSON.parse(text ?? 'null') as Partial<Activity> | null
      return typeof activity?.text === 'string' && typeof activity.at === 'string' ? (activity as Activity) : undefined
    } catch {
      return undefined
    }
  }

  /** Records the branch's activity; `null` clears it. */
  const saveActivity = (branch: string, activity: Activity | null) => storage.write(activityPath(branch), JSON.stringify(activity))

  /** Modification time of the branch's activity file, `undefined` when there is none. */
  const activityChangedAt = async (branch: string) => (await storage.stat(activityPath(branch)))?.mtimeMs

  return { load, loadHistory, save, update, changedAt, loadActivity, saveActivity, activityChangedAt }
}

export type ReviewStore = ReturnType<typeof createReviewStore>
