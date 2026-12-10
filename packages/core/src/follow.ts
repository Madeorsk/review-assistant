import type { DiffFile, DiffHunk } from './diff.ts'
import { withReviewState, type Item, type LineRange, type Review } from './review.ts'

/** Where a range of the old side lands on the new side, and whether the diff changed lines inside it. */
type Moved = { file: string; range: LineRange; isChanged: boolean }

const oldEnd = (hunk: DiffHunk) => hunk.oldStart + hunk.oldLines - 1

/** New-side line of old line `line`: shifted by the hunks above it, or snapped to the edge of the hunk that changed it. */
const moveLine = (hunks: readonly DiffHunk[], line: number, edge: 'start' | 'end') => {
  let delta = 0
  for (const hunk of hunks) {
    if (hunk.oldLines === 0) {
      if (hunk.oldStart < line) delta += hunk.newLines
      continue
    }
    if (oldEnd(hunk) < line) delta += hunk.newLines - hunk.oldLines
    else if (hunk.oldStart <= line) {
      if (hunk.newLines === 0) return edge === 'start' ? hunk.newStart + 1 : hunk.newStart
      return edge === 'start' ? hunk.newStart : hunk.newStart + hunk.newLines - 1
    }
  }
  return line + delta
}

/**
 * Moves `range` of old-side `file` through the zero-context `files` diff.
 * A range whose lines were all deleted shrinks to one line where they stood. A deleted file keeps its range, marked changed.
 */
const moveRange = (files: readonly DiffFile[], file: string, range: LineRange): Moved => {
  const diff = files.find(candidate => candidate.oldPath === file)
  if (!diff || diff.isBinary) return { file, range, isChanged: false }
  if (!diff.newPath) return { file, range, isChanged: true }
  const isChanged = diff.hunks.some(hunk =>
    hunk.oldLines === 0 ? hunk.oldStart >= range.start && hunk.oldStart < range.end : hunk.oldStart <= range.end && oldEnd(hunk) >= range.start,
  )
  const start = moveLine(diff.hunks, range.start, 'start')
  const end = moveLine(diff.hunks, range.end, 'end')
  const moved = end < start ? { start: Math.max(1, end), end: Math.max(1, end) } : { start, end }
  return { file: diff.newPath, range: moved, isChanged }
}

const clamp = (range: LineRange, within: LineRange) => {
  const start = Math.min(Math.max(range.start, within.start), within.end)
  return { start, end: Math.min(Math.max(range.end, start), within.end) }
}

/** The point's items moved through the diff. Items whose lines changed lose their check, and so does a walkthrough with a changed step. */
const movePoint = (point: Review['points'][number], files: readonly DiffFile[]) => {
  const changed = new Set<number>()
  const codes = point.items.map(item => (item.kind === 'code' ? moveRange(files, item.file, item.range) : undefined))
  const items = point.items.map((item, index): Item => {
    const code = codes[index]
    if (item.kind === 'code' && code) {
      if (code.isChanged) changed.add(index)
      return { ...item, file: code.file, range: code.range }
    }
    if (item.kind !== 'walkthrough') return item
    const steps = item.steps.map(step => {
      const target = point.items[step.item]
      const targetMoved = codes[step.item]
      if (target?.kind !== 'code' || !targetMoved) return step
      const moved = moveRange(files, target.file, step.lines)
      if (moved.isChanged) changed.add(index)
      return { ...step, lines: clamp(moved.range, targetMoved.range) }
    })
    return { ...item, steps }
  })
  return withReviewState({ ...point, items, reviewedItems: (point.reviewedItems ?? []).filter(index => !changed.has(index)) })
}

/**
 * The review with every line range moved from its head to `head` through `files`, the zero-context diff between them:
 * code items, walkthrough steps, tests and line-anchored threads.
 * Items whose lines changed lose their check, tests whose lines changed get their verdict reset to `none`.
 */
export const followDiff = (review: Review, files: readonly DiffFile[], head: string): Review => ({
  ...review,
  head,
  points: review.points.map(point => movePoint(point, files)),
  tests: review.tests.map(test => {
    const moved = moveRange(files, test.file, test.range)
    return { ...test, file: moved.file, range: moved.range, verdict: moved.isChanged ? 'none' : test.verdict }
  }),
  threads: review.threads.map(thread => {
    if (!('file' in thread.anchor)) return thread
    const moved = moveRange(files, thread.anchor.file, thread.anchor.range)
    return { ...thread, anchor: { ...thread.anchor, file: moved.file, range: moved.range } }
  }),
})
