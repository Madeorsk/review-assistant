import { isItemReviewed, otherFiles, rankedPoints, threadsFor, threadsOnItem, type DiffFile, type Review, type ReviewPoint, type TestEntry, type Thread } from '@review-assistant/core'

/** One line of the pane's list. Its `key` is both the Button's key and the cursor's value. */
export type PaneRow =
  | { kind: 'point'; key: string; point: ReviewPoint }
  | { kind: 'item'; key: string; point: ReviewPoint; index: number }
  | { kind: 'step'; key: string; point: ReviewPoint; index: number; step: number }
  | { kind: 'thread'; key: string; thread: Thread }
  | { kind: 'test'; key: string; test: TestEntry }
  | { kind: 'files'; key: string }

const ROW_KEY = /^(point|item|step|thread|test):|^files$/

/** Whether an element key names a list row, not another control of the pane. */
export const isRowKey = (key: string) => ROW_KEY.test(key)

/**
 * The pane's list in reading order: each point, then its items, a walkthrough's steps and the threads on an item under it.
 * Then the tests with their challenges, the threads on no item, and the other changed files of the diff `files` when there are some.
 */
export const paneRows = (review: Review, files: readonly DiffFile[]): PaneRow[] => {
  const rows: PaneRow[] = []
  const listed = new Set<string>()
  const addThreads = (threads: Thread[]) => {
    for (const thread of threads) {
      if (listed.has(thread.id)) continue
      listed.add(thread.id)
      rows.push({ kind: 'thread', key: `thread:${thread.id}`, thread })
    }
  }
  for (const point of rankedPoints(review)) {
    rows.push({ kind: 'point', key: `point:${point.id}`, point })
    point.items.forEach((item, index) => {
      rows.push({ kind: 'item', key: `item:${point.id}:${index}`, point, index })
      if (item.kind === 'walkthrough') item.steps.forEach((_, step) => rows.push({ kind: 'step', key: `step:${point.id}:${index}:${step}`, point, index, step }))
      if (item.kind === 'code') addThreads(threadsFor(review, { file: item.file, range: item.range, title: '' }))
      addThreads(threadsOnItem(review, point.id, index))
    })
  }
  for (const test of review.tests) {
    rows.push({ kind: 'test', key: `test:${test.id}`, test })
    addThreads(review.threads.filter(({ anchor }) => 'testId' in anchor && anchor.testId === test.id))
  }
  addThreads(review.threads)
  if (otherFiles(review, files).length) rows.push({ kind: 'files', key: 'files' })
  return rows
}

/** Whether the row is something to check, and whether it is checked: an item reviewed, a test judged. */
const checkState = (row: PaneRow) => {
  if (row.kind === 'item') return isItemReviewed(row.point, row.index) ? 'checked' : 'unchecked'
  if (row.kind === 'test') return row.test.verdict === 'none' ? 'unchecked' : 'checked'
  return 'none'
}

/** Key of the first item or test left to check, `undefined` when all are. */
export const firstUnchecked = (rows: readonly PaneRow[]) => rows.find(row => checkState(row) === 'unchecked')?.key

/**
 * Where the cursor goes once the row keyed `key` was toggled, read from the rows after the toggle.
 * Checked, it goes to the next item or test left to check, wrapping to the first, or stays when none is left. Unchecked, it goes one row down.
 */
export const afterToggle = (rows: readonly PaneRow[], key: string) => {
  const index = rows.findIndex(row => row.key === key)
  const row = rows[index]
  if (!row) return key
  const checked = row.kind === 'point' ? row.point.reviewed : checkState(row) === 'checked'
  if (!checked) return rows[index + 1]?.key ?? key
  return rows.slice(index + 1).find(next => checkState(next) === 'unchecked')?.key ?? firstUnchecked(rows) ?? key
}

/**
 * First index of a window of `size` rows over `count`, moved from `start` only as far as it takes to keep `margin` rows
 * around `cursor`, so the rows stay put while the cursor moves inside the window.
 */
export const keepInView = (start: number, cursor: number, count: number, size: number, margin: number) => {
  const room = Math.min(margin, Math.floor((size - 1) / 2))
  const kept = Math.min(Math.max(start, cursor - size + 1 + room), cursor - room)
  return Math.max(0, Math.min(kept, count - size))
}

/** Index after the last block that fits `room` rows from `from`, `spare` rows kept free once a Markdown block is in. At least one block. */
const fitFrom = (blocks: readonly { rows: number; isMarkdown?: boolean }[], from: number, room: number, spare: number) => {
  let used = 0
  let hasMarkdown = false
  let end = from
  while (end < blocks.length) {
    const block = blocks[end]
    const limit = room - (hasMarkdown || block.isMarkdown ? spare : 0)
    if (end > from && used + block.rows > limit) break
    used += block.rows
    hasMarkdown ||= !!block.isMarkdown
    end++
  }
  return end
}

/**
 * The preview blocks shown from `offset`: as many as fit `room` rows, `spare` rows left free once Markdown, whose height is estimated, is shown.
 * `offset` is clamped to `lastOffset`, the first offset that shows the last block.
 */
export const previewWindow = <Block extends { rows: number; isMarkdown?: boolean }>(blocks: readonly Block[], offset: number, room: number, spare: number) => {
  let lastOffset = blocks.length ? blocks.length - 1 : 0
  while (lastOffset > 0 && fitFrom(blocks, lastOffset - 1, room, spare) === blocks.length) lastOffset--
  const start = Math.max(0, Math.min(offset, lastOffset))
  return { offset: start, lastOffset, blocks: blocks.slice(start, fitFrom(blocks, start, room, spare)) }
}

/** Splits text into lines of at most `width` columns, breaking between words where it can. */
export const wrapText = (text: string, width: number) =>
  text.split('\n').flatMap(paragraph => {
    const lines: string[] = []
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      for (let rest = word; rest; ) {
        const room = line ? width - line.length - 1 : width
        if (rest.length <= room) {
          line = line ? `${line} ${rest}` : rest
          rest = ''
        } else if (line) {
          lines.push(line)
          line = ''
        } else {
          lines.push(rest.slice(0, width))
          rest = rest.slice(width)
        }
      }
    }
    return [...lines, line]
  })

/** The text cut to `width` columns, an ellipsis ending a cut text. */
export const fit = (text: string, width: number) => (text.length <= width ? text : `${text.slice(0, Math.max(0, width - 1))}…`)
