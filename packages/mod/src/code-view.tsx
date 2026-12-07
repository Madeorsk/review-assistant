import type { CodeLine, LineRange } from '@review-assistant/core'
import type { Ui } from './ui.ts'

const BACKGROUND = { add: 'diffAddedDimmed', delete: 'diffRemovedDimmed', context: undefined } as const

/**
 * Draws code lines, one row each, with their numbers and highlighted by `path`'s language.
 * Lines inside `marked` carry a bar before their number. Rows are keyed `<keyPrefix>:<index>`.
 */
export const codeRows = (ui: Ui, props: { keyPrefix: string; path: string; lines: readonly CodeLine[]; marked?: LineRange }) => {
  const { Box, Text, Code } = ui
  return props.lines.map((line, index) => {
    const marked = !!props.marked && line.line !== undefined && line.line >= props.marked.start && line.line <= props.marked.end
    return (
      <Box key={`${props.keyPrefix}:${index}`} flexDirection="row" backgroundColor={BACKGROUND[line.kind]}>
        <Text dimColor={!marked}>{`${marked ? '┃' : ' '}${line.line === undefined ? '    -' : String(line.line).padStart(5)} `}</Text>
        <Code source={line.text} path={props.path} wrap="truncate-end" />
      </Box>
    )
  })
}
