export type DiffLine =
  | { type: 'context'; text: string; oldLine: number; newLine: number }
  | { type: 'add'; text: string; newLine: number }
  | { type: 'delete'; text: string; oldLine: number }

export type DiffHunk = {
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export type DiffFile = {
  /** `null` for an added file. */
  oldPath: string | null
  /** `null` for a deleted file. */
  newPath: string | null
  /** `newPath`, or `oldPath` for a deleted file. */
  path: string
  status: 'added' | 'deleted' | 'modified' | 'renamed'
  isBinary: boolean
  hunks: DiffHunk[]
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

const C_ESCAPES: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\', a: '\x07', b: '\b', f: '\f', r: '\r', v: '\v' }

const unquote = (path: string) => {
  if (!path.startsWith('"')) return path
  const bytes: number[] = []
  const encoder = new TextEncoder()
  for (let i = 1; i < path.length - 1; i++) {
    const char = path[i]
    if (char !== '\\') {
      bytes.push(...encoder.encode(char))
      continue
    }
    const next = path[++i]
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(path.slice(i, i + 3), 8))
      i += 2
    } else {
      bytes.push(...encoder.encode(C_ESCAPES[next] ?? next))
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

const stripPrefix = (path: string) => {
  const clean = unquote(path.replace(/\t$/, ''))
  if (clean === '/dev/null') return null
  return clean.replace(/^[ab]\//, '')
}

/** Paths from `diff --git a/X b/Y`, reliable only when both sides are equal, which holds for added, deleted and binary files. */
const headerPaths = (rest: string) => {
  if (rest.startsWith('"')) {
    const match = rest.match(/^("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*"|\S.*)$/)
    if (match) return { oldPath: stripPrefix(match[1]), newPath: stripPrefix(match[2]) }
  }
  const half = (rest.length - 1) / 2
  if (Number.isInteger(half) && rest.slice(2, half) === rest.slice(half + 3)) {
    return { oldPath: rest.slice(2, half), newPath: rest.slice(half + 3) }
  }
  const [oldPath, newPath] = rest.split(' ')
  return { oldPath: stripPrefix(oldPath), newPath: stripPrefix(newPath ?? oldPath) }
}

/**
 * Parses `git diff` output (unified format with `diff --git` headers) into files and hunks.
 * Line numbers are 1-based. Mode-only changes come out as modified files without hunks.
 */
export const parseDiff = (text: string) => {
  const files: DiffFile[] = []
  let file: DiffFile | undefined
  let hunk: DiffHunk | undefined
  let oldLine = 0
  let newLine = 0

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const { oldPath, newPath } = headerPaths(line.slice('diff --git '.length))
      file = { oldPath, newPath, path: newPath ?? oldPath ?? '', status: 'modified', isBinary: false, hunks: [] }
      files.push(file)
      hunk = undefined
      continue
    }
    if (!file) continue

    const header = line.match(HUNK_HEADER)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[3])
      hunk = {
        header: line,
        oldStart: oldLine,
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: newLine,
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      }
      file.hunks.push(hunk)
      continue
    }

    if (hunk) {
      if (line.startsWith('+')) hunk.lines.push({ type: 'add', text: line.slice(1), newLine: newLine++ })
      else if (line.startsWith('-')) hunk.lines.push({ type: 'delete', text: line.slice(1), oldLine: oldLine++ })
      else if (line.startsWith(' ')) hunk.lines.push({ type: 'context', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ })
      continue
    }

    if (line.startsWith('new file mode')) {
      file.status = 'added'
      file.oldPath = null
    } else if (line.startsWith('deleted file mode')) {
      file.status = 'deleted'
      file.newPath = null
    } else if (line.startsWith('rename from ')) {
      file.status = 'renamed'
      file.oldPath = unquote(line.slice('rename from '.length))
    } else if (line.startsWith('rename to ')) {
      file.status = 'renamed'
      file.newPath = unquote(line.slice('rename to '.length))
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      file.isBinary = true
    } else if (line.startsWith('--- ')) {
      if (file.status !== 'added') file.oldPath = stripPrefix(line.slice(4))
    } else if (line.startsWith('+++ ')) {
      if (file.status !== 'deleted') file.newPath = stripPrefix(line.slice(4))
    }
    file.path = file.newPath ?? file.oldPath ?? file.path
  }

  return files
}

/** Hunks of `file` whose head side overlaps the inclusive `range`. */
export const hunksOverlapping = (file: DiffFile, range: { start: number; end: number }) =>
  file.hunks.filter(hunk => hunk.newStart <= range.end && hunk.newStart + Math.max(hunk.newLines, 1) - 1 >= range.start)

/** One drawn line of code. `line` is its head-side number: absent on a deleted line, which cannot be selected. */
export type CodeLine = { kind: 'context' | 'add' | 'delete'; text: string; line?: number }

/** The lines of a diff hunk, in order. */
export const hunkLines = (hunk: DiffHunk): CodeLine[] =>
  hunk.lines.map(line => (line.type === 'delete' ? { kind: 'delete', text: line.text } : { kind: line.type, text: line.text, line: line.newLine }))

/** Head-side line numbers a cursor can stand on. */
export const selectableLines = (lines: readonly CodeLine[]) => lines.flatMap(line => (line.line === undefined ? [] : [line.line]))
