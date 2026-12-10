import { atom } from 'claude-code'
import type { PaneView } from '../plugin/types/index.d.ts'

export const paneView = atom(
  { plugin: 'review-assistant', key: 'view' } as const,
  { cursor: null, previewOffset: 0, composer: null } as PaneView,
  { shape: 'view-4' },
)

/** Bumped whenever the review file may have changed, so the pane redraws. */
export const reviewRevision = atom({ plugin: 'review-assistant', key: 'revision' } as const, 0, { shape: 'revision-1' })

/** Keys of what the agent was already woken for. */
export const dispatched = atom({ plugin: 'review-assistant', key: 'dispatched' } as const, [] as string[], { shape: 'dispatched-1' })

/** Whether a main-conversation turn is running. */
export const busy = atom({ plugin: 'review-assistant', key: 'busy' } as const, false, { shape: 'busy-1' })

/** URL of the web server the mod started for this session, `null` while none runs. */
export const webUrl = atom({ plugin: 'review-assistant', key: 'webUrl' } as const, null as string | null, { shape: 'web-url-1' })

/** What the agent is doing right now, e.g. `Reading src/a.ts`, `null` between turns. */
export const activity = atom({ plugin: 'review-assistant', key: 'activity' } as const, null as string | null, { shape: 'activity-1' })
