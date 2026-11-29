import { describe, expect, it } from 'vitest'
import { clickLine, initialSelection, isSelected, moveCursor, selectedRange, toggleAnchor } from './selection.ts'

const lines = [10, 11, 12, 15, 16]

describe('line selection', () => {
  it('starts on the first selectable line, or nowhere', () => {
    expect(initialSelection(lines)).toEqual({ cursor: 10 })
    expect(initialSelection([])).toBeUndefined()
  })

  it('moves the cursor over selectable lines only, clamped', () => {
    expect(moveCursor({ cursor: 12 }, lines, 1)).toEqual({ cursor: 15 })
    expect(moveCursor({ cursor: 16 }, lines, 1)).toEqual({ cursor: 16 })
    expect(moveCursor({ cursor: 10 }, lines, -1)).toEqual({ cursor: 10 })
  })

  it('selects from the anchor to the cursor in either direction', () => {
    const anchored = toggleAnchor({ cursor: 12 })
    expect(selectedRange(moveCursor(anchored, lines, 2))).toEqual({ start: 12, end: 16 })
    expect(selectedRange(moveCursor(anchored, lines, -2))).toEqual({ start: 10, end: 12 })
  })

  it('selects the cursor line alone without an anchor', () => {
    expect(selectedRange({ cursor: 11 })).toEqual({ start: 11, end: 11 })
  })

  it('drops the anchor on a second toggle', () => {
    expect(toggleAnchor(toggleAnchor({ cursor: 11 }))).toEqual({ cursor: 11 })
  })

  it('extends a range by clicking another line, resets by clicking the anchored line', () => {
    const first = clickLine(undefined, 11)
    expect(selectedRange(first)).toEqual({ start: 11, end: 11 })
    const extended = clickLine(first, 15)
    expect(selectedRange(extended)).toEqual({ start: 11, end: 15 })
    expect(clickLine(clickLine(undefined, 11), 11)).toEqual({ cursor: 11 })
  })

  it('tells whether a line is selected', () => {
    expect(isSelected({ cursor: 15, anchor: 11 }, 12)).toBe(true)
    expect(isSelected({ cursor: 15, anchor: 11 }, 16)).toBe(false)
    expect(isSelected(undefined, 12)).toBe(false)
  })
})
