import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeProcess, nodeStorage } from './node-adapters.ts'

const dir = () => mkdtempSync(join(tmpdir(), 'review-assistant-server-'))

describe('node storage', () => {
  it('reads a missing file as undefined', async () => {
    expect(await nodeStorage().read(join(dir(), 'nope.json'))).toBeUndefined()
    expect(await nodeStorage().stat(join(dir(), 'nope.json'))).toBeUndefined()
  })

  it('writes a file, creating its directories, and reads it back', async () => {
    const path = join(dir(), 'a/b/c.json')
    await nodeStorage().write(path, '{}')
    expect(await nodeStorage().read(path)).toBe('{}')
    expect((await nodeStorage().stat(path))?.mtimeMs).toBeGreaterThan(0)
  })
})

describe('node process', () => {
  it('runs a command in the given directory', async () => {
    const cwd = dir()
    writeFileSync(join(cwd, 'marker'), '')
    expect(await nodeProcess(cwd).run(['ls'])).toMatchObject({ exitCode: 0, stdout: 'marker\n' })
  })

  it('reports a non-zero exit code with stderr', async () => {
    const result = await nodeProcess(dir()).run(['git', 'rev-parse', 'HEAD'])
    expect(result.exitCode).not.toBe(0)
    expect(result.stderr).not.toBe('')
  })
})
