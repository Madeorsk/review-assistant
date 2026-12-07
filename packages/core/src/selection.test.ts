import { describe, expect, it } from 'vitest'
import { clickLine, isSelected, selectedRange } from './selection.ts'

describe('line selection', () => {
  it('selects from the anchor to the cursor in either direction', () => {
    expect(selectedRange({ anchor: 12, cursor: 16 })).toEqual({ start: 12, end: 16 })
    expect(selectedRange({ anchor: 12, cursor: 10 })).toEqual({ start: 10, end: 12 })
  })

  it('selects the cursor line alone without an anchor', () => {
    expect(selectedRange({ cursor: 11 })).toEqual({ start: 11, end: 11 })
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
