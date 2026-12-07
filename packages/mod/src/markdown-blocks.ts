import { wrapText } from './pane-rows.ts'

const FENCE = /^\s*(```|~~~)/
const HEADING = /^#{1,6}\s/
const SEGMENT_START = /^\s*([-*+]|\d+[.)]|>)\s/
const TABLE = /^\s*\|/

/** Splits Markdown into the blocks drawn one under the other: paragraphs, lists, quotes, tables, headings, and fenced code kept whole. */
export const markdownBlocks = (source: string) => {
  const blocks: string[] = []
  let current: string[] = []
  let fence: string | undefined
  const close = () => {
    if (current.length) blocks.push(current.join('\n'))
    current = []
  }
  for (const line of source.split('\n')) {
    if (fence) {
      current.push(line)
      if (line.trim().startsWith(fence)) {
        close()
        fence = undefined
      }
      continue
    }
    const opening = FENCE.exec(line)
    if (opening) {
      close()
      current = [line]
      fence = opening[1]
    } else if (!line.trim()) close()
    else if (HEADING.test(line)) {
      close()
      blocks.push(line)
    } else current.push(line)
  }
  close()
  return blocks
}

/** The text of a Markdown line as drawn: link targets and emphasis marks left out. */
const plain = (line: string) => line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`|~~/g, '')

/**
 * Rows a Markdown block takes once drawn `width` columns wide, estimated from its text: a paragraph's lines join, list items and quotes wrap
 * indented, code and tables take a row per line and their frame. Headings count a spare row.
 */
export const markdownRows = (block: string, width: number) => {
  const lines = block.split('\n')
  if (FENCE.test(lines[0])) return lines.length
  if (TABLE.test(lines[0])) return lines.length + 2
  if (HEADING.test(lines[0])) return wrapText(plain(lines[0].replace(HEADING, '')), width).length + 1
  const segments: string[] = []
  for (const line of lines) {
    if (SEGMENT_START.test(line) || !segments.length) segments.push(line.trim())
    else segments[segments.length - 1] += ` ${line.trim()}`
  }
  return segments.reduce((rows, segment) => rows + wrapText(plain(segment), SEGMENT_START.test(segment) ? width - 4 : width).length, 0)
}
