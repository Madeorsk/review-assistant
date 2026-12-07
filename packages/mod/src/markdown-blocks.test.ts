import { describe, expect, it } from 'vitest'
import { markdownBlocks, markdownRows } from './markdown-blocks.ts'

describe('markdown blocks', () => {
  it('split on blank lines and around headings', () => {
    expect(markdownBlocks('# Why\nFirst line\nsame paragraph\n\n- a\n- b')).toEqual(['# Why', 'First line\nsame paragraph', '- a\n- b'])
  })

  it('keep fenced code whole, blank lines included', () => {
    expect(markdownBlocks('Before\n```ts\nconst a = 1\n\nconst b = 2\n```\nAfter')).toEqual(['Before', '```ts\nconst a = 1\n\nconst b = 2\n```', 'After'])
  })

  it('drop blank lines around blocks', () => {
    expect(markdownBlocks('\n\nOnly\n\n\n')).toEqual(['Only'])
  })
})

describe('markdown rows', () => {
  it('join the lines of a paragraph before wrapping, as drawn', () => {
    expect(markdownRows('one\ntwo', 20)).toBe(1)
    expect(markdownRows('aaaa bbbb cccc', 9)).toBe(2)
  })

  it('wrap each list item on its own, indented', () => {
    expect(markdownRows('- first item\n- second', 20)).toBe(2)
    expect(markdownRows('- aaaa bbbb cccc', 13)).toBe(2)
  })

  it('leave link targets and emphasis marks out of the width', () => {
    expect(markdownRows('**bold** [link](https://example.com/very/long/path)', 12)).toBe(1)
  })

  it('count a row per line of code and table, with their frame', () => {
    expect(markdownRows('```\na\nb\n```', 40)).toBe(4)
    expect(markdownRows('| a | b |\n|---|---|\n| 1 | 2 |', 40)).toBe(5)
  })

  it('count a spare row under a heading', () => {
    expect(markdownRows('## Title', 40)).toBe(2)
  })
})
