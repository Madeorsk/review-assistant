import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { ProcessPort, StoragePort } from '@review-assistant/core'

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

/** Core's storage port over the local filesystem. Relative paths resolve against the process working directory. */
export const nodeStorage = (): StoragePort => ({
  read: path => readFile(path, 'utf8').catch(error => (isMissing(error) ? undefined : Promise.reject(error))),
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  },
  stat: path =>
    stat(path).then(
      ({ mtimeMs }) => ({ mtimeMs }),
      error => (isMissing(error) ? undefined : Promise.reject(error)),
    ),
})

/** Core's process port over `child_process`, running in `cwd`. Output up to 64 MiB per stream. */
export const nodeProcess = (cwd: string): ProcessPort => ({
  run: argv =>
    new Promise(resolve => {
      execFile(argv[0], argv.slice(1), { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
        const exitCode = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ exitCode, stdout, stderr })
      })
    }),
})
