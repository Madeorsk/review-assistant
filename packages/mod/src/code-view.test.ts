import { describe, expect, it } from 'vitest'
import { chunkLines, hunkLines, selectableLines } from './code-view.tsx'

const hunk = {
  header: '@@ -1,3 +1,3 @@',
  oldStart: 1,
  oldLines: 3,
  newStart: 1,
  newLines: 3,
  lines: [
    { type: 'context' as const, text: 'one', oldLine: 1, newLine: 1 },
    { type: 'delete' as const, text: 'two', oldLine: 2 },
    { type: 'add' as const, text: 'TWO', newLine: 2 },
  ],
}

describe('code view lines', () => {
  it('turns a hunk into lines numbered on the head side, deleted lines unnumbered', () => {
    expect(hunkLines(hunk)).toEqual([
      { kind: 'context', text: 'one', line: 1 },
      { kind: 'delete', text: 'two' },
      { kind: 'add', text: 'TWO', line: 2 },
    ])
  })

  it('lets the cursor stand only on head-side lines', () => {
    expect(selectableLines(hunkLines(hunk))).toEqual([1, 2])
  })

  it('splits sources longer than one drawing allows', () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ kind: 'context' as const, text: 'x'.repeat(9), line: i + 1 }))
    expect(chunkLines(lines, 25).map(chunk => chunk.length)).toEqual([2, 2, 1])
  })

  it('keeps a line longer than the limit alone in its chunk', () => {
    const lines = [
      { kind: 'context' as const, text: 'short', line: 1 },
      { kind: 'context' as const, text: 'x'.repeat(50), line: 2 },
    ]
    expect(chunkLines(lines, 20).map(chunk => chunk.length)).toEqual([1, 1])
  })
})
