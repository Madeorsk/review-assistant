import type { StoragePort } from '../store.ts'

/** In-memory `StoragePort` for tests. `files` is the backing map, readable and writable directly. */
export const createMemoryStorage = (initial: Record<string, string> = {}) => {
  const files = new Map(Object.entries(initial))
  const mtimes = new Map<string, number>()
  let clock = 0
  const storage: StoragePort = {
    read: async path => files.get(path),
    write: async (path, text) => {
      files.set(path, text)
      mtimes.set(path, ++clock)
    },
    stat: async path => (files.has(path) ? { mtimeMs: mtimes.get(path) ?? 0 } : undefined),
  }
  return { storage, files }
}
