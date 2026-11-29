import { isSelected, type DiffHunk, type LineSelection } from '@review-assistant/core'
import type { Ui } from './ui.ts'

/** One drawn line. `line` is its head-side number: absent on a deleted line, which cannot be selected. */
export type CodeLine = { kind: 'context' | 'add' | 'delete'; text: string; line?: number }

const MAX_CHARS_PER_DRAWING = 100_000

/** The lines of a diff hunk, in order. */
export const hunkLines = (hunk: DiffHunk): CodeLine[] =>
  hunk.lines.map(line => (line.type === 'delete' ? { kind: 'delete', text: line.text } : { kind: line.type, text: line.text, line: line.newLine }))

/** Head-side line numbers a cursor can stand on. */
export const selectableLines = (lines: readonly CodeLine[]) => lines.flatMap(line => (line.line === undefined ? [] : [line.line]))

/** Splits lines into groups each drawable in one pass, a long line alone when it exceeds the limit by itself. */
export const chunkLines = (lines: readonly CodeLine[], limit = MAX_CHARS_PER_DRAWING) => {
  const chunks: CodeLine[][] = []
  let current: CodeLine[] = []
  let size = 0
  for (const line of lines) {
    const length = line.text.length + 1
    if (current.length && size + length > limit) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(line)
    size += length
  }
  if (current.length) chunks.push(current)
  return chunks
}

const BACKGROUND = { add: 'diffAddedDimmed', delete: 'diffRemovedDimmed', context: undefined } as const

/**
 * Draws lines with their numbers, the selected range marked, highlighted by `path`'s language.
 * Each selectable line is a Button keyed `<keyPrefix>:<line>`: a press calls `onLine`.
 * The keyboard moves the cursor with `j`/`k` and anchors a range with `v` through `onMove` and `onAnchor`.
 */
export const codeView = (
  ui: Ui,
  props: {
    keyPrefix: string
    path: string
    lines: readonly CodeLine[]
    selection?: LineSelection
    onLine: (line: number) => void
    onMove: (delta: number) => void
    onAnchor: () => void
  },
) => {
  const { Box, Text, Button, Code } = ui
  const row = (line: CodeLine, index: number) => {
    const selected = line.line !== undefined && isSelected(props.selection, line.line)
    const isCursor = line.line !== undefined && props.selection?.cursor === line.line
    const marker = isCursor ? '▶' : selected ? '┃' : ' '
    return (
      <Box key={`${props.keyPrefix}:row:${index}`} flexDirection="row" backgroundColor={BACKGROUND[line.kind]}>
        {line.line === undefined ? (
          <Text dimColor>{'      -'}</Text>
        ) : (
          <Button key={`${props.keyPrefix}:${line.line}`} plain dimColor={!selected} onPress={() => props.onLine(line.line!)}>
            {`${marker}${String(line.line).padStart(5)} `}
          </Button>
        )}
        <Code source={line.text} path={props.path} wrap="truncate-end" />
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      {chunkLines(props.lines).map((chunk, index) => (
        <Box key={`${props.keyPrefix}:chunk:${index}`} flexDirection="column">
          {chunk.map((line, offset) => row(line, index * 100_000 + offset))}
        </Box>
      ))}
      <Box flexDirection="row" gap={2}>
        <Button key={`${props.keyPrefix}:down`} hotkey="j" plain onPress={() => props.onMove(1)}>
          down
        </Button>
        <Button key={`${props.keyPrefix}:up`} hotkey="k" plain onPress={() => props.onMove(-1)}>
          up
        </Button>
        <Button key={`${props.keyPrefix}:anchor`} hotkey="v" plain onPress={props.onAnchor}>
          {props.selection?.anchor === undefined ? 'start range' : 'end range'}
        </Button>
      </Box>
    </Box>
  )
}
