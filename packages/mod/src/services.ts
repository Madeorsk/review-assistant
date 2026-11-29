import type { EngineInterface } from 'claude-code'
import { createGitReader, createReviewService, createReviewStore, rootedStorage, WEB_INFO_PATH } from '@review-assistant/core'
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

/** URL of the web UI a running review MCP server announced for this repo, `undefined` when none runs. */
export async function readWebUrl($: EngineInterface) {
  const git = createGitReader(engineProcess($))
  const text = await rootedStorage(fsStorage($), git.repoRoot)
    .read(WEB_INFO_PATH)
    .catch(() => undefined)
  if (!text) return undefined
  try {
    const { url } = JSON.parse(text)
    return typeof url === 'string' ? url : undefined
  } catch {
    return undefined
  }
}
