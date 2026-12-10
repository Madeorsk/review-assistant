export type PaneComposer = { kind: 'live' | 'batched'; applyNow: boolean; challenge?: boolean } | { reply: string }
export type PaneView = {
  cursor: string | null
  previewOffset: number
  composer: PaneComposer | null
}

declare module 'claude-code' {
  interface PluginState {
    'review-assistant': {
      view: Shaped<PaneView>
      revision: Shaped<number>
      dispatched: Shaped<string[]>
      busy: Shaped<boolean>
      webUrl: Shaped<string | null>
      activity: Shaped<string | null>
    }
  }
}
