import { isSelected, selectedRange, type CodeLine, type LineSelection } from '@review-assistant/core'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useHighlightedLines } from '../highlight.ts'

type Props = {
  path: string
  lines: readonly CodeLine[]
  selection?: LineSelection
  onSelectionChange: (selection: LineSelection) => void
  /** Drawn under the last selected line once a selection is made, e.g. a comment composer. */
  composer?: ReactNode
}

const SIGN = { add: '+', delete: '-', context: ' ' } as const
const LINE_BACKGROUND = { add: 'bg-diff-add', delete: 'bg-diff-delete', context: '' } as const

/**
 * Code or diff lines with head-side line numbers and highlighting.
 * Pressing a numbered line selects it, dragging over lines selects the range, shift+press extends the current selection.
 * Deleted lines show but cannot be selected.
 */
export const DiffView = ({ path, lines, selection, onSelectionChange, composer }: Props) => {
  const tokens = useHighlightedLines(
    path,
    lines.map(line => line.text),
  )
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    if (!isDragging) return
    const stop = () => setIsDragging(false)
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [isDragging])

  const range = selection && selectedRange(selection)

  return (
    <div className="overflow-x-auto rounded-lg border font-mono text-[13px] leading-normal select-none" role="table" aria-label={path}>
      {lines.map((line, index) => {
        const number = line.line
        const selected = number !== undefined && isSelected(selection, number)
        return (
          <div key={index}>
            <div
              role="row"
              className={cn(
                'flex whitespace-pre',
                LINE_BACKGROUND[line.kind],
                number !== undefined && 'cursor-pointer',
                selected && 'bg-line-selected shadow-[inset_3px_0_var(--primary)]',
              )}
              aria-selected={selected}
              data-line={number}
              onMouseDown={event => {
                if (number === undefined || event.button !== 0) return
                event.preventDefault()
                onSelectionChange(
                  event.shiftKey && selection ? { anchor: selection.anchor ?? selection.cursor, cursor: number } : { anchor: number, cursor: number },
                )
                setIsDragging(true)
              }}
              onMouseEnter={() => {
                if (isDragging && number !== undefined && selection) onSelectionChange({ anchor: selection.anchor ?? selection.cursor, cursor: number })
              }}
            >
              <span className="w-16 shrink-0 pr-3 text-right text-muted-foreground">{number ?? ''}</span>
              <span className="w-6 shrink-0 text-muted-foreground">{SIGN[line.kind]}</span>
              <code className="dark:[&_span]:text-(--shiki-dark)!">
                {tokens?.[index]
                  ? tokens[index].map((token, offset) => (
                      <span key={offset} style={token.htmlStyle}>
                        {token.content}
                      </span>
                    ))
                  : line.text}
              </code>
            </div>
            {composer && range && !isDragging && number === range.end ? <div className="border-y px-3 py-2 font-sans whitespace-normal select-text">{composer}</div> : null}
          </div>
        )
      })}
    </div>
  )
}
