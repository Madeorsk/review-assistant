import { batchableThreads } from './batch.ts'
import { hunkLines, hunksOverlapping, type CodeLine, type DiffFile } from './diff.ts'
import type { Anchor, CodeItem, LineRange, Review } from './review.ts'

/** The entry a review UI shows in detail. On a point, `item` picks one of its items; without it, the point itself. */
export type ReviewFocus = { kind: 'point' | 'test' | 'file'; id: string; item?: number }

/** What a review UI shows in detail: a file, optionally narrowed to a range. `testId` is set on a test, `reviewed` on a point. */
export type FocusTarget = { file: string; range?: LineRange; title: string; reviewed?: boolean; testId?: string; verdict?: Review['tests'][number]['verdict'] }

const CONTEXT_LINES = 3

/** Reviewed counts of review points, tests with a verdict, and batchable threads. */
export const progress = (review: Review) => ({
  points: { done: review.points.filter(point => point.reviewed).length, total: review.points.length },
  tests: { done: review.tests.filter(test => test.verdict !== 'none').length, total: review.tests.length },
  batchable: batchableThreads(review).length,
})

/** Whether every point of `review` is reviewed and every test judged ok. A review without points is never done. */
export const isReviewDone = (review: Review) => {
  const { points } = progress(review)
  return points.total > 0 && points.done === points.total && review.tests.every(test => test.verdict === 'ok')
}

/** Paths of test files by convention: `*.test.*`, `*.spec.*`, or under a `test`, `tests`, `__tests__` or `spec` folder. */
const TEST_FILE = /\.(test|spec)\.[^/]+$|(^|\/)(tests?|__tests__|spec)\//

/**
 * Changed files no review point shows any code of, in diff order, with their line counts. Test files are left out: the tests step covers them.
 * `isNonCritical` marks a file the agent listed as not worth reviewing; another one is a file it left out of the review.
 */
export const otherFiles = (review: Review, files: readonly DiffFile[]) => {
  const covered = new Set(review.points.flatMap(point => point.items.flatMap(item => (item.kind === 'code' ? [item.file] : []))))
  const tests = new Set(review.tests.map(test => test.file))
  return files
    .filter(file => !covered.has(file.path) && !tests.has(file.path) && !TEST_FILE.test(file.path))
    .map(file => {
      const lines = file.hunks.flatMap(hunkLines)
      return {
        path: file.path,
        status: file.status,
        added: lines.filter(line => line.kind === 'add').length,
        deleted: lines.filter(line => line.kind === 'delete').length,
        isNonCritical: review.nonCriticalFiles.includes(file.path),
      }
    })
}

/** Review points, most critical first. */
export const rankedPoints = (review: Review) => [...review.points].sort((a, b) => a.rank - b.rank)

/** True when no added or deleted line of the diff falls inside the code item's range: a context chunk. */
export const isUnchangedChunk = (files: readonly DiffFile[], chunk: Pick<CodeItem, 'file' | 'range'>) => {
  const file = files.find(candidate => candidate.path === chunk.file)
  const inRange = (line: number) => line >= chunk.range.start && line <= chunk.range.end
  return !(file?.hunks ?? []).some(hunk => {
    const lines = hunkLines(hunk)
    return lines.some((line, index) => {
      if (line.kind === 'add') return inRange(line.line!)
      if (line.kind !== 'delete') return false
      const next = lines.slice(index).find(candidate => candidate.line !== undefined)?.line ?? hunk.newStart + hunk.newLines
      return inRange(next) || inRange(next - 1)
    })
  })
}

/** The focused entry, `undefined` once it left the review. */
export const focusTarget = (review: Review, focus: ReviewFocus | null): FocusTarget | undefined => {
  if (!focus) return undefined
  if (focus.kind === 'point') {
    const point = review.points.find(candidate => candidate.id === focus.id)
    const focused = focus.item === undefined ? undefined : point?.items[focus.item]
    const code = focused?.kind === 'code' ? focused : point?.items.find(item => item.kind === 'code')
    return point && code && { file: code.file, range: code.range, title: `#${point.rank} ${point.title} · ${code.note}`, reviewed: point.reviewed }
  }
  if (focus.kind === 'test') {
    const test = review.tests.find(candidate => candidate.id === focus.id)
    return (
      test && { file: test.file, range: test.range, title: test.summary ? `${test.title} · ${test.summary}` : test.title, testId: test.id, verdict: test.verdict }
    )
  }
  return review.nonCriticalFiles.includes(focus.id) ? { file: focus.id, title: focus.id } : undefined
}

/**
 * Lines to show for a target: the diff hunks meeting its range, or every hunk of the file without a range.
 * When no hunk meets the range (an unchanged related test), the range with a few lines around it, from `fileText`.
 */
export const linesFor = (files: readonly DiffFile[], target: FocusTarget, fileText?: string): CodeLine[] => {
  const file = files.find(candidate => candidate.path === target.file)
  const hunks = file ? (target.range ? hunksOverlapping(file, target.range) : file.hunks) : []
  if (hunks.length) return hunks.flatMap(hunkLines)
  if (!target.range || fileText === undefined) return []
  const all = fileText.split('\n')
  const start = Math.max(1, target.range.start - CONTEXT_LINES)
  const end = Math.min(all.length, target.range.end + CONTEXT_LINES)
  return all.slice(start - 1, end).map((text, index) => ({ kind: 'context', text, line: start + index }))
}

/**
 * Lines of a chunk only: the head lines inside its range from the diff, with deleted lines falling between them,
 * or the range from `fileText` when no hunk meets it. Never a whole file.
 */
export const chunkLines = (files: readonly DiffFile[], chunk: Pick<CodeItem, 'file' | 'range'>, fileText?: string): CodeLine[] => {
  const file = files.find(candidate => candidate.path === chunk.file)
  const hunks = file ? hunksOverlapping(file, chunk.range) : []
  const inRange = (line: number) => line >= chunk.range.start && line <= chunk.range.end
  if (hunks.length) {
    const lines = hunks.flatMap(hunkLines)
    return lines.filter((line, index) => {
      if (line.line !== undefined) return inRange(line.line)
      const next = lines.slice(index).find(candidate => candidate.line !== undefined)?.line
      const previous = lines.slice(0, index).findLast(candidate => candidate.line !== undefined)?.line
      return next !== undefined ? inRange(next) : previous !== undefined && inRange(previous)
    })
  }
  if (fileText === undefined) return []
  const all = fileText.split('\n')
  return all.slice(chunk.range.start - 1, Math.min(all.length, chunk.range.end)).map((text, index) => ({ kind: 'context', text, line: chunk.range.start + index }))
}

/** Threads anchored in the target's file and meeting its range, plus, for a test, the threads challenging it. */
export const threadsFor = (review: Review, target: FocusTarget) =>
  review.threads.filter(({ anchor }) => {
    if ('testId' in anchor) return anchor.testId === target.testId
    if ('pointId' in anchor) return false
    return anchor.file === target.file && (!target.range || (anchor.range.start <= target.range.end && anchor.range.end >= target.range.start))
  })

/** Short label of a thread's anchor: `file:start-end`, `test: <title>` for a challenged test, `item: <title>` for a text, diagram or image item. */
export const anchorLabel = (review: Review, anchor: Anchor) => {
  if ('testId' in anchor) return `test: ${review.tests.find(test => test.id === anchor.testId)?.title ?? anchor.testId}`
  if ('pointId' in anchor) return `item: ${anchor.title}`
  return `${anchor.file}:${anchor.range.start}-${anchor.range.end}`
}

/** The threads on item `index` of the point. */
export const threadsOnItem = (review: Review, pointId: string, index: number) =>
  review.threads.filter(({ anchor }) => 'pointId' in anchor && anchor.pointId === pointId && anchor.item === index)

/**
 * The part of the review on `files` or `pointIds`: whole points showing one of the files in a code item or named by id,
 * tests in the files, and the threads on those files, points and tests. Without either filter, the whole review.
 */
export const reviewSlice = (review: Review, filter: { files?: string[]; pointIds?: string[] }) => {
  if (!filter.files && !filter.pointIds) return review
  const files = new Set(filter.files)
  const points = review.points.filter(
    point => filter.pointIds?.includes(point.id) || point.items.some(item => item.kind === 'code' && files.has(item.file)),
  )
  const tests = review.tests.filter(test => files.has(test.file))
  const threads = review.threads.filter(({ anchor }) => {
    if ('testId' in anchor) return tests.some(test => test.id === anchor.testId)
    if ('pointId' in anchor) return points.some(point => point.id === anchor.pointId)
    return files.has(anchor.file)
  })
  return { branch: review.branch, base: review.base, head: review.head, revision: review.revision, points, tests, threads }
}

/** Text of the lines inside `range`, for a thread's snippet. */
export const snippetOf = (lines: readonly CodeLine[], range: LineRange) =>
  lines
    .filter(line => line.line !== undefined && line.line >= range.start && line.line <= range.end)
    .map(line => line.text)
    .join('\n')
