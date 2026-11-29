import { atom } from 'claude-code'
import type { PaneView } from '../plugin/types/index.d.ts'

export const paneView = atom(
  { plugin: 'review-assistant', key: 'view' } as const,
  { focus: null, selection: null, composer: null, showNonCritical: false } as PaneView,
  { shape: 'view-1' },
)

/** Bumped whenever the review file may have changed, so the pane redraws. */
export const reviewRevision = atom({ plugin: 'review-assistant', key: 'revision' } as const, 0, { shape: 'revision-1' })
