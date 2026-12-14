import { z } from 'zod'
import type { StoragePort } from './store.ts'

/** How many earlier versions of a review its history keeps when no settings say otherwise. */
export const DEFAULT_HISTORY_SIZE = 10

export const SettingsSchema = z.object({
  /** How many earlier versions of a review its history keeps. `0` keeps none. */
  historySize: z.int().min(0).optional(),
})

export type Settings = z.infer<typeof SettingsSchema>

/** `review`: the branch's review only. `repo`: every review of the repo. `user`: every repo of the user. The narrower wins. */
export type SettingsScope = 'review' | 'repo' | 'user'

export const SETTINGS_SCOPES: readonly SettingsScope[] = ['review', 'repo', 'user']

export class InvalidSettingsError extends Error {
  constructor(
    readonly path: string,
    reason: string,
  ) {
    super(`Invalid settings in ${path}: ${reason}`)
    this.name = 'InvalidSettingsError'
  }
}

/** Repo-relative path of a branch's review settings, beside its review file. */
export const reviewSettingsPath = (branch: string) => `.claude/code-review/${branch}.settings`

/** Repo-relative path of the repo's review settings. No branch's files can take it: git refuses ref names starting with a dot. */
export const REPO_SETTINGS_PATH = '.claude/code-review/.settings.json'

/** Absolute path of the user's review settings under their `home` folder. */
export const userSettingsPath = (home: string) => `${home}/.claude/code-review/settings.json`

/**
 * Reads and writes review settings at three scopes, each a JSON file like `{ "historySize": 10 }`.
 * `home` resolves the user's home folder, `undefined` when unknown: the user scope is then left out.
 */
export const createSettingsStore = (storage: StoragePort, home: () => Promise<string | undefined>) => {
  /** The file of `scope`, `undefined` for the user scope without a home folder. */
  const pathOf = async (scope: SettingsScope, branch: string) => {
    if (scope === 'review') return reviewSettingsPath(branch)
    if (scope === 'repo') return REPO_SETTINGS_PATH
    const folder = await home()
    return folder ? userSettingsPath(folder) : undefined
  }

  /** The settings of `scope`, empty when its file does not exist. Throws `InvalidSettingsError` on a file it cannot read. */
  const load = async (scope: SettingsScope, branch: string) => {
    const path = await pathOf(scope, branch)
    const text = path && (await storage.read(path))
    if (!path || text === undefined) return {}
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw new InvalidSettingsError(path, 'not valid JSON')
    }
    const parsed = SettingsSchema.safeParse(json)
    if (!parsed.success) throw new InvalidSettingsError(path, z.prettifyError(parsed.error))
    return parsed.data
  }

  /** History size of the branch's review: from the narrowest scope setting it, else `DEFAULT_HISTORY_SIZE`. Unreadable files are skipped. */
  const historySize = async (branch: string) => {
    for (const scope of SETTINGS_SCOPES) {
      const size = (await load(scope, branch).catch(() => ({}) as Settings)).historySize
      if (size !== undefined) return size
    }
    return DEFAULT_HISTORY_SIZE
  }

  /**
   * Merges `change` into the settings of `scope` and saves them. A `null` value removes the setting, so a wider scope applies again.
   * Throws when the user scope has no home folder, or the current file cannot be read.
   */
  const save = async (scope: SettingsScope, branch: string, change: { [Key in keyof Settings]: Settings[Key] | null }) => {
    const path = await pathOf(scope, branch)
    if (!path) throw new Error('No home folder for the user settings')
    const merged = Object.fromEntries(Object.entries({ ...(await load(scope, branch)), ...change }).filter(([, value]) => value !== null))
    const settings = SettingsSchema.parse(merged)
    await storage.write(path, `${JSON.stringify(settings, null, 2)}\n`)
    return settings
  }

  return { pathOf, load, historySize, save }
}

export type SettingsStore = ReturnType<typeof createSettingsStore>
