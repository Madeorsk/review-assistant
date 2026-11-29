import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,3 +1,3 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '',
].join('\n')

const GIT: Record<string, { exitCode: number; stdout: string }> = {
  'git rev-parse --show-toplevel': { exitCode: 0, stdout: '/repo\n' },
  'git rev-parse --abbrev-ref HEAD': { exitCode: 0, stdout: 'feat/x\n' },
  'git rev-parse --verify --quiet origin/HEAD^{commit}': { exitCode: 1, stdout: '' },
  'git rev-parse --verify --quiet main^{commit}': { exitCode: 0, stdout: 'base123\n' },
  'git merge-base HEAD main': { exitCode: 0, stdout: 'base123\n' },
  'git rev-parse HEAD': { exitCode: 0, stdout: 'head456\n' },
  'git -c core.quotePath=false diff --no-color --no-ext-diff -M base123 HEAD': { exitCode: 0, stdout: DIFF },
}

/**
 * Answers the mod's `$.fs` and `$.process` calls from memory: a repo on branch `feat/x` changing `src/a.ts` against `main`.
 * Returns the file map, readable and writable by the test.
 */
export const fakeRepo = (on: On) => {
  const files = new Map<string, string>()
  on('fs.exists', (_, e) => ({ value: files.has(e.path) }))
  on('fs.read', (_, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: files.get(e.path)?.length ?? 0, mtimeMs: 1, isLink: false } }))
  on('process.run', (_, e) => {
    const answer = GIT[e.argv.join(' ')] ?? { exitCode: 128, stdout: '' }
    return { value: { ...answer, stderr: answer.exitCode ? `unexpected ${e.argv.join(' ')}` : '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return files
}

export const REVIEW_PATH = '/repo/.claude/code-review/feat/x.json'

/** Calls one of the mod's agent tools by its short name, as the model would. */
export const callTool = ($: Parameters<TestBody>[0], name: string, input: Record<string, unknown> = {}) =>
  $.tool.call({ tool: `mcp__review-assistant__${name}`, ...input } as never)
