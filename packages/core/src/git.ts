import { parseDiff } from './diff.ts'

/** Command execution a host provides to core. Runs `argv` without a shell, in the reviewed repo. */
export type ProcessPort = {
  run: (argv: readonly string[]) => Promise<{ exitCode: number; stdout: string; stderr: string; isStdoutTruncated?: boolean }>
}

export const BASE_CANDIDATES = ['origin/HEAD', 'main', 'master'] as const

export class NoBaseError extends Error {
  constructor(readonly tried: readonly string[]) {
    super(`No diff base found. Tried: ${tried.join(', ')}`)
    this.name = 'NoBaseError'
  }
}

export class GitError extends Error {
  constructor(
    readonly argv: readonly string[],
    readonly stderr: string,
  ) {
    super(`${argv.join(' ')} failed: ${stderr.trim() || 'no output'}`)
    this.name = 'GitError'
  }
}

/** Reads the branch diff of the repo the process port runs in. */
export const createGitReader = (process: ProcessPort) => {
  const git = async (...args: string[]) => {
    const argv = ['git', ...args]
    const result = await process.run(argv)
    if (result.exitCode !== 0) throw new GitError(argv, result.stderr)
    if (result.isStdoutTruncated) throw new GitError(argv, 'output too large')
    return result.stdout
  }

  const commitExists = async (ref: string) => (await process.run(['git', 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).exitCode === 0

  /** Name of the checked-out branch. Throws `GitError` on a detached HEAD. */
  const currentBranch = async () => {
    const branch = (await git('rev-parse', '--abbrev-ref', 'HEAD')).trim()
    if (branch === 'HEAD') throw new GitError(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], 'detached HEAD, no branch to review')
    return branch
  }

  /**
   * Merge-base of HEAD with `override` when given, else with the first existing of `origin/HEAD`, `main`, `master`.
   * Throws `NoBaseError` naming every ref tried when none exists.
   */
  const resolveBase = async (override?: string) => {
    const candidates = override ? [override] : BASE_CANDIDATES
    for (const ref of candidates) {
      if (await commitExists(ref)) return (await git('merge-base', 'HEAD', ref)).trim()
    }
    throw new NoBaseError(candidates)
  }

  /** Absolute path of the repo's top-level directory. */
  const repoRoot = async () => (await git('rev-parse', '--show-toplevel')).trim()

  /** Absolute path of the repo's git folder: `.git`, or a worktree's own folder in the main repo's. */
  const gitDir = async () => (await git('rev-parse', '--absolute-git-dir')).trim()

  /** Parsed `base..HEAD` diff for a known base commit. */
  const diffFrom = async (base: string) => parseDiff(await git('-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-M', base, 'HEAD'))

  /** Parsed zero-context diff between two commits: each hunk spans exactly the lines it changes. */
  const diffBetween = async (from: string, to: string) =>
    parseDiff(await git('-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-M', '-U0', from, to))

  /** Commit hash of HEAD. */
  const headCommit = async () => (await git('rev-parse', 'HEAD')).trim()

  /** The branch, its base and head commits, and the parsed `base..HEAD` diff. */
  const readBranchDiff = async (override?: string) => {
    const [branch, base, head] = await Promise.all([currentBranch(), resolveBase(override), headCommit()])
    return { branch, base, head, files: await diffFrom(base) }
  }

  /** Content of a repo-relative file at a commit. Throws `GitError` when the commit has no such file. */
  const showAt = (ref: string, path: string) => git('show', `${ref}:${path}`)

  /** Content of a repo-relative file at HEAD. Throws `GitError` when HEAD has no such file. */
  const showAtHead = (path: string) => showAt('HEAD', path)

  return { currentBranch, resolveBase, repoRoot, gitDir, headCommit, readBranchDiff, diffFrom, diffBetween, showAt, showAtHead }
}

export type GitReader = ReturnType<typeof createGitReader>
