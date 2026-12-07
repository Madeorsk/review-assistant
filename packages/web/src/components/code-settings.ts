import { andromedaInit } from '@uiw/codemirror-theme-andromeda'
import { auraInit } from '@uiw/codemirror-theme-aura'
import { draculaInit } from '@uiw/codemirror-theme-dracula'
import { githubDarkInit, githubLight } from '@uiw/codemirror-theme-github'
import { tokyoNightInit } from '@uiw/codemirror-theme-tokyo-night'
import { vscodeDarkInit } from '@uiw/codemirror-theme-vscode'
import { useSyncExternalStore } from 'react'
import { reviewTheme } from './review-theme.ts'

const DEEP = { background: '#0b0c12', gutterBackground: '#0b0c12' }

/** Code themes by name. Review, the app's own, follows the page's light or dark scheme; the other dark ones share a near-black background. */
export const CODE_THEMES = {
  Review: reviewTheme,
  'Tokyo Night': tokyoNightInit({ settings: DEEP }),
  Aura: auraInit({ settings: DEEP }),
  Andromeda: andromedaInit({ settings: DEEP }),
  Dracula: draculaInit({ settings: DEEP }),
  'VS Code Dark': vscodeDarkInit({ settings: DEEP }),
  'GitHub Dark': githubDarkInit({ settings: DEEP }),
  'GitHub Light': githubLight,
}

export type CodeThemeName = keyof typeof CODE_THEMES
export type CodeSettings = { theme: CodeThemeName; size: number }

export const MIN_CODE_SIZE = 11
export const MAX_CODE_SIZE = 22
const DEFAULTS: CodeSettings = { theme: 'Review', size: 14 }
const STORAGE_KEY = 'review-assistant.code-settings'

const isThemeName = (name: unknown): name is CodeThemeName => typeof name === 'string' && name in CODE_THEMES

const load = (): CodeSettings => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      theme: isThemeName(saved.theme) ? saved.theme : DEFAULTS.theme,
      size: Number.isInteger(saved.size) ? Math.min(MAX_CODE_SIZE, Math.max(MIN_CODE_SIZE, saved.size)) : DEFAULTS.size,
    }
  } catch {
    return DEFAULTS
  }
}

let current = load()
const listeners = new Set<() => void>()

/** Changes the code settings of every code view, remembered in this browser. The size is clamped to 11 to 22 px. */
export const setCodeSettings = (change: Partial<CodeSettings>) => {
  current = { ...current, ...change, size: Math.min(MAX_CODE_SIZE, Math.max(MIN_CODE_SIZE, change.size ?? current.size)) }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
  } catch {}
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The code theme and size shared by every code view, re-rendering on change. */
export const useCodeSettings = () => useSyncExternalStore(subscribe, () => current)
