import type { EngineInterface } from 'claude-code'
import { createGitReader, createReviewService, createReviewStore } from '@review-assistant/core'
import { engineProcess, fsStorage } from './adapters.ts'

/** The review service of the session's repo, over this hook's `$`. */
export const reviewService = ($: EngineInterface) =>
  createReviewService({
    store: createReviewStore(fsStorage($.fs)),
    git: createGitReader(engineProcess($.process)),
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
  })
