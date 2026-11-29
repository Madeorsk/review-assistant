import { describe, expect, it } from 'vitest'
import { hunkLines, hunksOverlapping, parseDiff, selectableLines } from './diff.ts'

const lines = (...rows: string[]) => rows.join('\n')

describe('parseDiff', () => {
  it('parses a modified file with old and new line numbers', () => {
    const [file] = parseDiff(
      lines(
        'diff --git a/src/auth.ts b/src/auth.ts',
        'index 1111111..2222222 100644',
        '--- a/src/auth.ts',
        '+++ b/src/auth.ts',
        '@@ -10,3 +10,3 @@ export const verify = () => {',
        ' const now = Date.now()',
        '-if (token.exp < now) {',
        '+if (token.exp <= now) {',
        '   throw new Expired()',
      ),
    )
    expect(file).toMatchObject({ path: 'src/auth.ts', oldPath: 'src/auth.ts', newPath: 'src/auth.ts', status: 'modified', isBinary: false })
    expect(file.hunks).toEqual([
      {
        header: '@@ -10,3 +10,3 @@ export const verify = () => {',
        oldStart: 10,
        oldLines: 3,
        newStart: 10,
        newLines: 3,
        lines: [
          { type: 'context', text: 'const now = Date.now()', oldLine: 10, newLine: 10 },
          { type: 'delete', text: 'if (token.exp < now) {', oldLine: 11 },
          { type: 'add', text: 'if (token.exp <= now) {', newLine: 11 },
          { type: 'context', text: '  throw new Expired()', oldLine: 12, newLine: 12 },
        ],
      },
    ])
  })

  it('parses an added file', () => {
    const [file] = parseDiff(
      lines(
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        'index 0000000..3333333',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '@@ -0,0 +1,2 @@',
        '+export const a = 1',
        '+export const b = 2',
      ),
    )
    expect(file).toMatchObject({ path: 'src/new.ts', oldPath: null, newPath: 'src/new.ts', status: 'added' })
    expect(file.hunks[0].lines.map(l => l.type === 'add' && l.newLine)).toEqual([1, 2])
  })

  it('parses a deleted file under its old path', () => {
    const [file] = parseDiff(
      lines(
        'diff --git a/src/old.ts b/src/old.ts',
        'deleted file mode 100644',
        'index 4444444..0000000',
        '--- a/src/old.ts',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-export const gone = true',
      ),
    )
    expect(file).toMatchObject({ path: 'src/old.ts', oldPath: 'src/old.ts', newPath: null, status: 'deleted' })
    expect(file.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0 })
  })

  it('parses a pure rename without hunks', () => {
    const [file] = parseDiff(
      lines('diff --git a/src/a.ts b/src/b.ts', 'similarity index 100%', 'rename from src/a.ts', 'rename to src/b.ts'),
    )
    expect(file).toMatchObject({ path: 'src/b.ts', oldPath: 'src/a.ts', newPath: 'src/b.ts', status: 'renamed', hunks: [] })
  })

  it('flags a binary file', () => {
    const [file] = parseDiff(
      lines(
        'diff --git a/logo.png b/logo.png',
        'new file mode 100644',
        'index 0000000..5555555',
        'Binary files /dev/null and b/logo.png differ',
      ),
    )
    expect(file).toMatchObject({ path: 'logo.png', status: 'added', isBinary: true, hunks: [] })
  })

  it('keeps paths containing spaces', () => {
    const [file] = parseDiff(
      lines(
        'diff --git a/docs/my notes.md b/docs/my notes.md',
        'new file mode 100644',
        'Binary files /dev/null and b/docs/my notes.md differ',
      ),
    )
    expect(file.path).toBe('docs/my notes.md')
  })

  it('decodes quoted paths with escaped characters', () => {
    const [file] = parseDiff(
      lines(
        'diff --git "a/caf\\303\\251.ts" "b/caf\\303\\251.ts"',
        '--- "a/caf\\303\\251.ts"',
        '+++ "b/caf\\303\\251.ts"',
        '@@ -1 +1 @@',
        '-a',
        '+b',
      ),
    )
    expect(file.path).toBe('café.ts')
  })

  it('ignores the no-newline marker', () => {
    const [file] = parseDiff(
      lines('diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b'),
    )
    expect(file.hunks[0].lines).toEqual([
      { type: 'delete', text: 'a', oldLine: 1 },
      { type: 'add', text: 'b', newLine: 1 },
    ])
  })

  it('parses several files and hunks', () => {
    const files = parseDiff(
      lines(
        'diff --git a/a.ts b/a.ts',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1 +1 @@',
        '-1',
        '+2',
        '@@ -20,2 +20,3 @@',
        ' x',
        '+y',
        ' z',
        'diff --git a/b.ts b/b.ts',
        '--- a/b.ts',
        '+++ b/b.ts',
        '@@ -5 +5 @@',
        '-p',
        '+q',
      ),
    )
    expect(files.map(f => [f.path, f.hunks.length])).toEqual([
      ['a.ts', 2],
      ['b.ts', 1],
    ])
    expect(files[0].hunks[1].lines.map(l => (l.type === 'delete' ? null : l.newLine))).toEqual([20, 21, 22])
  })

  it('returns no files for empty output', () => {
    expect(parseDiff('')).toEqual([])
  })
})

describe('hunksOverlapping', () => {
  const [file] = parseDiff(
    lines('diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,2 +1,3 @@', ' a', '+b', ' c', '@@ -20,2 +21,2 @@', '-x', '+y', ' z'),
  )

  it('keeps hunks whose head side meets the range', () => {
    expect(hunksOverlapping(file, { start: 3, end: 21 }).map(h => h.newStart)).toEqual([1, 21])
    expect(hunksOverlapping(file, { start: 22, end: 30 }).map(h => h.newStart)).toEqual([21])
  })

  it('returns none outside every hunk', () => {
    expect(hunksOverlapping(file, { start: 4, end: 20 })).toEqual([])
  })
})

describe('hunkLines', () => {
  const [file] = parseDiff(lines('diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,3 +1,3 @@', ' one', '-two', '+TWO', ' three'))

  it('numbers lines on the head side, deleted lines unnumbered', () => {
    expect(hunkLines(file.hunks[0])).toEqual([
      { kind: 'context', text: 'one', line: 1 },
      { kind: 'delete', text: 'two' },
      { kind: 'add', text: 'TWO', line: 2 },
      { kind: 'context', text: 'three', line: 3 },
    ])
  })

  it('lets the cursor stand only on head-side lines', () => {
    expect(selectableLines(hunkLines(file.hunks[0]))).toEqual([1, 2, 3])
  })
})
