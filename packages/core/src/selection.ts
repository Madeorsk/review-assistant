import type { LineRange } from './review.ts'

/**
 * A line cursor with an optional range anchor, over selectable line numbers.
 * The selected range spans from `anchor` to `cursor`, or is the cursor line alone without an anchor.
 */
export type LineSelection = { cursor: number; anchor?: number }

/** Inclusive range covered by the selection. */
export const selectedRange = (selection: LineSelection): LineRange => {
  const other = selection.anchor ?? selection.cursor
  return { start: Math.min(other, selection.cursor), end: Math.max(other, selection.cursor) }
}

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
