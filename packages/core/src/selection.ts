import type { LineRange } from './review.ts'

/**
 * A line cursor with an optional range anchor, over selectable line numbers.
 * The selected range spans from `anchor` to `cursor`, or is the cursor line alone without an anchor.
 */
export type LineSelection = { cursor: number; anchor?: number }

/** Selection on the first selectable line, `undefined` when there is none. */
export const initialSelection = (lines: readonly number[]): LineSelection | undefined =>
  lines.length ? { cursor: lines[0] } : undefined

/** Inclusive range covered by the selection. */
export const selectedRange = (selection: LineSelection): LineRange => {
  const other = selection.anchor ?? selection.cursor
  return { start: Math.min(other, selection.cursor), end: Math.max(other, selection.cursor) }
}

/** Moves the cursor `delta` selectable lines, clamped to the first and last. Keeps the anchor. */
export const moveCursor = (selection: LineSelection, lines: readonly number[], delta: number): LineSelection => {
  if (!lines.length) return selection
  const index = Math.max(0, lines.indexOf(selection.cursor))
  const next = lines[Math.min(lines.length - 1, Math.max(0, index + delta))]
  return { ...selection, cursor: next }
}

/** Starts a range at the cursor, or drops the anchor when one is set. */
export const toggleAnchor = (selection: LineSelection): LineSelection =>
  selection.anchor === undefined ? { ...selection, anchor: selection.cursor } : { cursor: selection.cursor }

/**
 * Applies a click on `line`: the first click selects the line and anchors a range there,
 * a click on another line extends the range to it, a click on the anchored line alone resets to that line.
 */
export const clickLine = (selection: LineSelection | undefined, line: number): LineSelection => {
  if (!selection || selection.anchor === undefined) return { cursor: line, anchor: line }
  if (selection.anchor === line && selection.cursor === line) return { cursor: line }
  return { cursor: line, anchor: selection.anchor }
}

/** Whether `line` is inside the selected range. */
export const isSelected = (selection: LineSelection | undefined, line: number) => {
  if (!selection) return false
  const range = selectedRange(selection)
  return line >= range.start && line <= range.end
}
