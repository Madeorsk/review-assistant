import type { EngineInterface } from 'claude-code'
import { createGitReader, createReviewService, createReviewStore, createSettingsStore, rootedStorage } from '@review-assistant/core'
import { engineProcess, fsStorage } from './adapters.ts'

/** The review service of the session's repo, over this hook's `$`. Review files live under the repo root, user settings under `HOME`. */
export function reviewService($: EngineInterface) {
  const git = createGitReader(engineProcess($))
  const storage = rootedStorage(fsStorage($), git.repoRoot)
  const settings = createSettingsStore(storage, () => $.env.get('HOME'))
  return createReviewService({
    store: createReviewStore(storage, { historySize: settings.historySize }),
    settings,
    git,
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
  })
}

