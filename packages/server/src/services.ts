import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { createGitReader, createReviewService, createReviewStore, createSettingsStore, rootedStorage } from '@review-assistant/core'
import { nodeProcess, nodeStorage } from './node-adapters.ts'

/** The review service of the git repo containing `cwd`. Review files live under the repo root. */
export const createNodeService = (cwd: string) => {
  const git = createGitReader(nodeProcess(cwd))
  const storage = rootedStorage(nodeStorage(), git.repoRoot)
  const settings = createSettingsStore(storage, async () => homedir())
  return createReviewService({
    store: createReviewStore(storage, { historySize: settings.historySize }),
    settings,
    git,
    now: () => new Date().toISOString(),
    newId: randomUUID,
  })
}
