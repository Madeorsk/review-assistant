import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

/** Read by the inline script of `index.html` too, which applies the theme before the first paint. */
const STORAGE_KEY = 'review-assistant.theme'

const isChoice = (value: unknown): value is ThemeChoice => value === 'system' || value === 'light' || value === 'dark'

const load = (): ThemeChoice => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return isChoice(saved) ? saved : 'system'
  } catch {
    return 'system'
  }
}

let current = load()
const listeners = new Set<() => void>()
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')

const apply = () => {
  document.documentElement.dataset.theme = current === 'system' ? (systemDark.matches ? 'dark' : 'light') : current
}
systemDark.addEventListener('change', apply)
apply()

/** Switches the whole page between light and dark, or back to the system's scheme, remembered in this browser. */
export const setTheme = (choice: ThemeChoice) => {
  current = choice
  try {
    localStorage.setItem(STORAGE_KEY, choice)
  } catch {}
  apply()
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The theme choice, re-rendering on change. */
export const useTheme = () => useSyncExternalStore(subscribe, () => current)
