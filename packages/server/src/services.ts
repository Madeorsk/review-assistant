import { randomUUID } from 'node:crypto'
import { createGitReader, createReviewService, createReviewStore, rootedStorage } from '@review-assistant/core'
import { nodeProcess, nodeStorage } from './node-adapters.ts'

/** The review service of the git repo containing `cwd`. Review files live under the repo root. */
export const createNodeService = (cwd: string) => {
  const git = createGitReader(nodeProcess(cwd))
  return createReviewService({
    store: createReviewStore(rootedStorage(nodeStorage(), git.repoRoot)),
    git,
    now: () => new Date().toISOString(),
    newId: randomUUID,
  })
}
