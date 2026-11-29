import type { EngineInterface } from 'claude-code'
import type { ProcessPort, StoragePort } from '@review-assistant/core'

/** Core's storage port over the mod's `$.fs`. Paths resolve against the session's working directory. */
export const fsStorage = (fs: EngineInterface['fs']): StoragePort => ({
  read: async path => ((await fs.exists(path)) ? fs.read(path) : undefined),
  write: (path, text) => fs.write(path, text),
  stat: async path => ((await fs.exists(path)) ? { mtimeMs: (await fs.stat(path)).mtimeMs } : undefined),
})

/** Core's process port over the mod's `$.process`, run in the session's working directory. */
export const engineProcess = (process: EngineInterface['process']): ProcessPort => ({
  run: async argv => {
    const result = await process.run(argv)
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr, isStdoutTruncated: result.isStdoutTruncated }
  },
})
