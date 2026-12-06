import type { DiffHunk, LineRange } from '@review-assistant/core'
import { javascript } from '@codemirror/lang-javascript'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, lineNumbers } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { blockSlots, codeViewTheme, gitDiff, hiddenAround, hiddenLines, selectedLines, setBlocks } from './code-extensions.ts'
import { CODE_THEMES, useCodeSettings } from './code-settings.ts'

/** A React block drawn under a head line, e.g. a thread or a comment composer. */
export type CodeBlock = { key: string; line: number; node: ReactNode }

type Props = {
  /** Repo-relative path, also picking the syntax highlighting. */
  path: string
  /** File text at HEAD. */
  text: string
  /** Git hunks of the file: added lines are marked, removed lines drawn with their base line numbers. */
  hunks: readonly DiffHunk[]
  /** Lines to show; the others hide behind "N hidden lines" bars. The whole file without it. */
  range?: LineRange
  /** Lines selected for a comment. Setting other lines selects them in the view and scrolls to them; `undefined` clears the selection. */
  selection?: LineRange
  onSelectionChange: (selection: LineRange | undefined) => void
  blocks?: readonly CodeBlock[]
  /** Classes of the outer box, e.g. a max height: the code scrolls inside it. */
  className?: string
  /** Called with the editor once created, and with `undefined` once destroyed. */
  onView?: (view: EditorView | undefined) => void
  /** More CodeMirror extensions, e.g. code navigation. Keep it the same value between renders: a new one rebuilds the view. */
  extensions?: Extension
}

const NO_EXTENSIONS: Extension = []
const NO_BLOCKS: readonly CodeBlock[] = []

const SCRIPT = /\.(m|c)?(j|t)sx?$/

const languageFor = (path: string) => {
  const match = SCRIPT.exec(path)
  return match ? javascript({ typescript: match[2] === 't', jsx: path.endsWith('x') }) : []
}

/**
 * Read-only code of a HEAD file with line numbers and wrapped lines, git's added and removed lines,
 * hidden lines around `range`, line selection reported through `onSelectionChange`, and `blocks` under their lines.
 * Theme and size follow the shared code settings.
 */
export const CodeView = ({ path, text, hunks, range, selection, onSelectionChange, blocks = NO_BLOCKS, extensions = NO_EXTENSIONS, onView, className }: Props) => {
  const host = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<EditorView>()
  const [containers] = useState(() => new Map<string, HTMLElement>())
  const [themeSlot] = useState(() => new Compartment())
  const settings = useCodeSettings()
  const onSelection = useRef(onSelectionChange)
  onSelection.current = onSelectionChange
  const onViewRef = useRef(onView)
  onViewRef.current = onView
  const hunksKey = JSON.stringify(hunks)

  const container = (key: string) => {
    let element = containers.get(key)
    if (!element) {
      element = document.createElement('div')
      element.className = 'cm-block-slot'
      containers.set(key, element)
    }
    return element
  }

  useEffect(() => {
    const state = EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        EditorView.lineWrapping,
        EditorState.readOnly.of(true),
        languageFor(path),
        themeSlot.of(CODE_THEMES[settings.theme]),
        codeViewTheme,
        gitDiff(hunks),
        hiddenLines(hiddenAround(text.split('\n').length, range)),
        blockSlots(container),
        EditorView.updateListener.of(update => {
          if (update.selectionSet && update.transactions.some(transaction => transaction.isUserEvent('select'))) {
            onSelection.current(selectedLines(update.state))
          }
        }),
        extensions,
      ],
    })
    const created = new EditorView({ state, parent: host.current! })
    setView(created)
    onViewRef.current?.(created)
    return () => {
      onViewRef.current?.(undefined)
      created.destroy()
      setView(undefined)
    }
  }, [path, text, hunksKey, range?.start, range?.end, extensions])

  useEffect(() => {
    view?.dispatch({ effects: themeSlot.reconfigure(CODE_THEMES[settings.theme]) })
  }, [view, settings.theme])

  const slotKeys = blocks.map(block => `${block.key}@${block.line}`).join('|')
  useEffect(() => {
    view?.dispatch({ effects: setBlocks.of(blocks.map(({ key, line }) => ({ key, line }))) })
  }, [view, slotKeys])

  useEffect(() => {
    if (!view) return
    const { main } = view.state.selection
    if (!selection) {
      if (!main.empty) view.dispatch({ selection: { anchor: main.head } })
      return
    }
    const shown = selectedLines(view.state)
    if (shown?.start === selection.start && shown.end === selection.end) return
    const { doc } = view.state
    if (selection.end > doc.lines) return
    view.dispatch({ selection: { anchor: doc.line(selection.start).from, head: doc.line(selection.end).to }, scrollIntoView: true })
  }, [view, selection?.start, selection?.end])

  useLayoutEffect(() => {
    view?.requestMeasure()
  })

  return (
    <div className={cn('overflow-hidden rounded-lg border [&_.cm-editor]:max-h-[inherit] [&_.cm-scroller]:overflow-auto', className)} style={{ '--code-size': `${settings.size}px` } as CSSProperties}>
      <div ref={host} aria-label={`Code of ${path}`} role="region" />
      {view ? blocks.map(block => createPortal(block.node, container(block.key), block.key)) : null}
    </div>
  )
}
