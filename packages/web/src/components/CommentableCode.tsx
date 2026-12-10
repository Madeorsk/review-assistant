import { anchorLabel, type DiffHunk, type LineRange, type Review } from '@review-assistant/core'
import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { useEffect, useState } from 'react'
import { api } from '../api.ts'
import { clampRange } from './code-extensions.ts'
import { CodeView, type CodeBlock } from './CodeView.tsx'
import { Composer, ThreadView } from './ThreadView.tsx'

type Props = {
  review: Review
  file: string
  /** File text at HEAD. */
  text: string
  hunks: readonly DiffHunk[]
  /** Lines shown; threads anchored outside them are left to other views. The whole file without it. */
  range?: LineRange
  extensions?: Extension
  onView?: (view: EditorView | undefined) => void
  className?: string
  /** Runs a server action, then reloads the review. */
  act: (action: () => Promise<unknown>) => void
  /** Lines lit as the active walkthrough step. */
  highlight?: LineRange
  /** Each new value selects the shown lines and puts the cursor in the comment box. */
  commentSignal?: number
}

const overlaps = (a: LineRange, b: LineRange) => a.start <= b.end && a.end >= b.start

/** A code view where selected lines open a floating comment composer and threads show under the lines they are anchored on. */
export const CommentableCode = ({ review, file, text, hunks, range, extensions, onView, className, act, commentSignal, highlight }: Props) => {
  const [selection, setSelection] = useState<LineRange>()
  const [focusComposer, setFocusComposer] = useState(false)
  const lines = text.split('\n')

  useEffect(() => {
    if (!commentSignal) return
    setSelection(clampRange(range ?? { start: 1, end: lines.length }, lines.length))
    setFocusComposer(true)
  }, [commentSignal])

  const blocks: CodeBlock[] = review.threads.flatMap(thread => {
    const { anchor } = thread
    if (!('file' in anchor) || anchor.file !== file || (range && !overlaps(anchor.range, range))) return []
    return {
      key: `thread-${thread.id}`,
      line: Math.min(anchor.range.end, range?.end ?? lines.length),
      node: (
        <div className="px-3 font-sans">
          <ThreadView
            thread={thread}
            anchor={anchorLabel(review, anchor)}
            onReply={text => act(() => api.reply(thread.id, text))}
            onValidate={() => act(() => api.validate(thread.id))}
            onApplyNow={applyNow => act(() => api.setApplyNow(thread.id, applyNow))}
            onSolve={() => act(() => api.solve(thread.id))}
          />
        </div>
      ),
    }
  })
  const popover = selection && {
    line: selection.end,
    onClose: () => setSelection(undefined),
    node: (
      <div className="font-sans shadow-2xl">
        <Composer
          rangeLabel={`${file}:${selection.start}-${selection.end}`}
          autoFocus={focusComposer}
          onSubmit={comment =>
            act(async () => {
              const snippet = lines.slice(selection.start - 1, selection.end).join('\n')
              await api.comment({ anchor: { file, range: selection, snippet }, ...comment })
              setSelection(undefined)
            })
          }
        />
      </div>
    ),
  }

  return (
    <CodeView
      path={file}
      text={text}
      hunks={hunks}
      range={range}
      selection={selection}
      onSelectionChange={(next, byPointer) => {
        setSelection(next)
        setFocusComposer(byPointer && !!next)
      }}
      blocks={blocks}
      popover={popover}
      highlight={highlight}
      extensions={extensions}
      onView={onView}
      className={className}
    />
  )
}
