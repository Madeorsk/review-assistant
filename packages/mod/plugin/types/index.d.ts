export type PaneFocus = { kind: 'point' | 'test'; id: string; chunk?: number }
export type PaneSelection = { cursor: number; anchor?: number }
export type PaneComposer = { kind: 'live' | 'batched'; applyNow: boolean; challenge?: boolean }
export type PaneView = {
  focus: PaneFocus | null
  selection: PaneSelection | null
  composer: PaneComposer | null
  showNonCritical: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'review-assistant': {
      view: Shaped<PaneView>
      revision: Shaped<number>
      dispatched: Shaped<string[]>
      busy: Shaped<boolean>
      webUrl: Shaped<string | null>
    }
  }
}
