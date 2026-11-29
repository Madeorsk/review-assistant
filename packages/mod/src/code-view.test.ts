import { describe, expect, it } from 'vitest'
import { chunkLines } from './code-view.tsx'

describe('code view lines', () => {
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
