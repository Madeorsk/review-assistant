import type { EngineInterface } from 'claude-code'
import { createGitReader, createReviewService, createReviewStore, rootedStorage } from '@review-assistant/core'
import { engineProcess, fsStorage } from './adapters.ts'

/** The review service of the session's repo, over this hook's `$`. Review files live under the repo root. */
export function reviewService($: EngineInterface) {
  const git = createGitReader(engineProcess($))
  return createReviewService({
    store: createReviewStore(rootedStorage(fsStorage($), git.repoRoot)),
    git,
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
  })
}

