import { realpathSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createGitReader, GitError, NoBaseError } from './git.ts'
import { createGitRepo } from './testing/git-repo.ts'

describe('git reader', () => {
  it('diffs the branch against its merge-base with main', async () => {
    const repo = createGitRepo()
    const base = repo.commit({ 'a.ts': 'one\n' })
    repo.git('switch', '-q', '-c', 'feat/login')
    const head = repo.commit({ 'a.ts': 'two\n' })
    repo.git('switch', '-q', 'main')
    repo.commit({ 'unrelated.ts': 'main moved on\n' })
    repo.git('switch', '-q', 'feat/login')

    const diff = await createGitReader(repo.process).readBranchDiff()

    expect(diff).toMatchObject({ branch: 'feat/login', base, head })
    expect(diff.files.map(f => f.path)).toEqual(['a.ts'])
  })

  it('prefers origin/HEAD over main', async () => {
    const repo = createGitRepo()
    const remoteBase = repo.commit({ 'a.ts': '1\n' })
    repo.git('update-ref', 'refs/remotes/origin/main', remoteBase)
    repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    repo.commit({ 'a.ts': '2\n' })
    repo.git('switch', '-q', '-c', 'feat/x')

    expect(await createGitReader(repo.process).resolveBase()).toBe(remoteBase)
  })

  it('falls back to master', async () => {
    const repo = createGitRepo()
    repo.git('branch', '-m', 'master')
    const base = repo.commit({ 'a.ts': '1\n' })
    repo.git('switch', '-q', '-c', 'feat/x')
    repo.commit({ 'a.ts': '2\n' })

    expect(await createGitReader(repo.process).resolveBase()).toBe(base)
  })

  it('uses the merge-base with an overriding ref', async () => {
    const repo = createGitRepo()
    repo.commit({ 'a.ts': '1\n' })
    const stacked = repo.commit({ 'a.ts': '2\n' })
    repo.git('branch', 'parent')
    repo.git('switch', '-q', '-c', 'child')
    repo.commit({ 'a.ts': '3\n' })

    const diff = await createGitReader(repo.process).readBranchDiff('parent')

    expect(diff.base).toBe(stacked)
    expect(diff.files[0].hunks[0].lines).toContainEqual({ type: 'add', text: '3', newLine: 1 })
  })

  it('names every ref tried when no base exists', async () => {
    const repo = createGitRepo()
    repo.git('branch', '-m', 'trunk')
    repo.commit({ 'a.ts': '1\n' })

    const error = await createGitReader(repo.process).resolveBase().catch(e => e)

    expect(error).toBeInstanceOf(NoBaseError)
    expect(error.message).toContain('origin/HEAD, main, master')
  })

  it('names the overriding ref when it does not exist', async () => {
    const repo = createGitRepo()
    repo.commit({ 'a.ts': '1\n' })

    await expect(createGitReader(repo.process).resolveBase('nope')).rejects.toThrow('Tried: nope')
  })

  it('refuses a detached HEAD', async () => {
    const repo = createGitRepo()
    const sha = repo.commit({ 'a.ts': '1\n' })
    repo.git('switch', '-q', '--detach', sha)

    await expect(createGitReader(repo.process).currentBranch()).rejects.toBeInstanceOf(GitError)
  })

  it('ignores uncommitted changes', async () => {
    const repo = createGitRepo()
    repo.commit({ 'a.ts': '1\n' })
    repo.git('switch', '-q', '-c', 'feat/x')
    repo.commit({ 'b.ts': 'committed\n' })
    writeFileSync(`${repo.dir}/c.ts`, 'uncommitted\n')
    repo.git('add', 'c.ts')

    const diff = await createGitReader(repo.process).readBranchDiff()

    expect(diff.files.map(f => f.path)).toEqual(['b.ts'])
  })

  it('finds the repo root', async () => {
    const repo = createGitRepo()
    repo.commit({ 'a.ts': '1\n' })
    expect(await createGitReader(repo.process).repoRoot()).toBe(realpathSync(repo.dir))
  })

  it('fails with git output when the process reports truncated output', async () => {
    const reader = createGitReader({ run: async () => ({ exitCode: 0, stdout: 'main\n', stderr: '', isStdoutTruncated: true }) })
    await expect(reader.currentBranch()).rejects.toThrow('output too large')
  })
})
