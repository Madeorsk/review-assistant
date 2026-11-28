import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProcessPort } from '../git.ts'

/** A throwaway git repo in the OS temp dir, with a `ProcessPort` running in it. */
export const createGitRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-assistant-'))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    })
  git('init', '-q', '-b', 'main')

  const process: ProcessPort = {
    run: async argv => {
      try {
        const stdout = execFileSync(argv[0], argv.slice(1), { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        return { exitCode: 0, stdout, stderr: '' }
      } catch (error) {
        const failure = error as { status?: number; stdout?: string; stderr?: string }
        return { exitCode: failure.status ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
      }
    },
  }

  const commit = (files: Record<string, string>, message = 'change') => {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text)
    git('add', '-A')
    git('commit', '-q', '--allow-empty', '-m', message)
    return git('rev-parse', 'HEAD').trim()
  }

  return { dir, git, process, commit }
}
