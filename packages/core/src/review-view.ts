import { batchableThreads } from './batch.ts'
import { hunkLines, hunksOverlapping, type CodeLine, type DiffFile } from './diff.ts'
import type { LineRange, Review } from './review.ts'

/** The entry a review UI shows in detail. */
export type ReviewFocus = { kind: 'part' | 'test' | 'file'; id: string }

/** What a review UI shows in detail: a file, optionally narrowed to a range. */
export type FocusTarget = { file: string; range?: LineRange; title: string; reviewed?: boolean }

const CONTEXT_LINES = 3

/** Reviewed counts of critical parts and tests. */
export const progress = (review: Review) => ({
  parts: { done: review.criticalParts.filter(part => part.reviewed).length, total: review.criticalParts.length },
  tests: { done: review.tests.filter(test => test.reviewed).length, total: review.tests.length },
  batchable: batchableThreads(review).length,
})

/** Critical parts, most critical first. */
export const rankedParts = (review: Review) => [...review.criticalParts].sort((a, b) => a.rank - b.rank)

/** The focused entry, `undefined` once it left the review. */
export const focusTarget = (review: Review, focus: ReviewFocus | null): FocusTarget | undefined => {
  if (!focus) return undefined
  if (focus.kind === 'part') {
    const part = review.criticalParts.find(candidate => candidate.id === focus.id)
    return part && { file: part.file, range: part.range, title: `#${part.rank} ${part.symbol ?? part.file} · ${part.reason}`, reviewed: part.reviewed }
  }
  if (focus.kind === 'test') {
    const test = review.tests.find(candidate => candidate.id === focus.id)
    return test && { file: test.file, range: test.range, title: test.summary ? `${test.title} · ${test.summary}` : test.title, reviewed: test.reviewed }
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

/** Threads anchored in the target's file and meeting its range. */
export const threadsFor = (review: Review, target: FocusTarget) =>
  review.threads.filter(
    thread =>
      thread.anchor.file === target.file &&
      (!target.range || (thread.anchor.range.start <= target.range.end && thread.anchor.range.end >= target.range.start)),
  )

/** Text of the lines inside `range`, for a thread's snippet. */
export const snippetOf = (lines: readonly CodeLine[], range: LineRange) =>
  lines
    .filter(line => line.line !== undefined && line.line >= range.start && line.line <= range.end)
    .map(line => line.text)
    .join('\n')
