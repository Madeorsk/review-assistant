import type { DiffHunk, LineRange } from '@review-assistant/core'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorState, type Extension, type StateEffect } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, lineNumbers } from '@codemirror/view'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { blockSlots, codeViewTheme, gitDiff, hiddenAround, hiddenLines, popoverSlot, selectedLines, setBlocks, setHighlight, setPopover, stepHighlight } from './code-extensions.ts'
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
  /** `byPointer` is true for a selection made with the mouse, reported when the button is released. */
  onSelectionChange: (selection: LineRange | undefined, byPointer: boolean) => void
  blocks?: readonly CodeBlock[]
  /** Floats over the code under its line without moving any line, e.g. a comment composer. Escape calls `onClose`. */
  popover?: { line: number; node: ReactNode; onClose: () => void }
  /** Lines lit as the active walkthrough step, scrolled to the middle of the screen when they change. */
  highlight?: LineRange
  /** Classes of the outer box, e.g. a max height: the code scrolls inside it. */
  className?: string
  /** Called with the editor once created, and with `undefined` once destroyed. */
  onView?: (view: EditorView | undefined) => void
  /** More CodeMirror extensions, e.g. code navigation. Keep it the same value between renders: a new one rebuilds the view. */
  extensions?: Extension
}

const NO_EXTENSIONS: Extension = []
const NO_BLOCKS: readonly CodeBlock[] = []

/** Line height of the code, in code sizes; sizes the placeholder of an editor not created yet, before any editor was drawn. */
const LINE_HEIGHT = 1.6

/** Box heights and shown lines summed over the editors drawn so far, each counted once at its latest size: the real height of a line. */
const drawn = { height: 0, lines: 0 }

/** How far from the screen an editor gets created; further away, it is dropped for a placeholder of its height. */
const NEAR_MARGIN = '1500px 0px'

/** The closest ancestor of `element` that scrolls vertically, `null` when the page itself scrolls. */
const scrollParent = (element: HTMLElement) => {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

/**
 * Whether `element` is within about two screens of what its scrolling ancestor shows. Always true where the browser cannot tell.
 * The margin only reaches past the observer's root, so the root is that ancestor, not the viewport.
 */
const useNearViewport = (element: RefObject<HTMLElement | null>) => {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !element.current) return
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root: scrollParent(element.current), rootMargin: NEAR_MARGIN })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [])
  return near
}

const jinja = languages.find(language => language.name === 'Jinja')

/** Twig shares Jinja's tag syntax, so `.twig` files reuse the Jinja grammar, which highlights the HTML around the tags too. */
const twig = jinja && LanguageDescription.of({ name: 'Twig', extensions: ['twig'], load: () => jinja.load() })

/** Languages CodeMirror can highlight, Twig included. */
export const LANGUAGES = twig ? [twig, ...languages] : languages

/** The language of `path` by its file name, `undefined` for a file CodeMirror has no grammar for. Its support loads on first use. */
const languageFor = (path: string) => LanguageDescription.matchFilename(LANGUAGES, path.split('/').pop() ?? path) ?? undefined

/**
 * Read-only code of a HEAD file with line numbers and wrapped lines, git's added and removed lines,
 * hidden lines around `range`, line selection reported through `onSelectionChange` once the mouse is released,
 * `blocks` under their lines and a floating `popover`.
 * Theme and size follow the shared code settings.
 */
export const CodeView = ({ path, text, hunks, range, selection, onSelectionChange, blocks = NO_BLOCKS, popover, highlight, extensions = NO_EXTENSIONS, onView, className }: Props) => {
  const host = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<EditorView>()
  const [containers] = useState(() => new Map<string, HTMLElement>())
  const [themeSlot] = useState(() => new Compartment())
  const [languageSlot] = useState(() => new Compartment())
  const settings = useCodeSettings()
  const onSelection = useRef(onSelectionChange)
  onSelection.current = onSelectionChange
  const onViewRef = useRef(onView)
  onViewRef.current = onView
  const hunksKey = JSON.stringify(hunks)
  const isDragging = useRef(false)
  const [popoverBox] = useState(() => {
    const element = document.createElement('div')
    element.className = 'cm-comment-popover'
    return element
  })
  const onPopoverClose = useRef(popover?.onClose)
  onPopoverClose.current = popover?.onClose

  const outer = useRef<HTMLDivElement>(null)
  const near = useNearViewport(outer)
  const lastHeight = useRef<number>(undefined)
  const lineCount = text.split('\n').length
  const shownLines = range ? Math.max(1, Math.min(range.end, lineCount) - range.start + 1) + 2 : lineCount
  const counted = useRef({ height: 0, lines: 0 })
  /** Keeps the box's whole height, border included, for the placeholder that stands in for the editor once it is dropped. */
  const rememberHeight = () => {
    const height = outer.current?.offsetHeight
    if (!height) return
    lastHeight.current = height
    drawn.height += height - counted.current.height
    drawn.lines += shownLines - counted.current.lines
    counted.current = { height, lines: shownLines }
  }
  const viewRef = useRef<EditorView>(undefined)
  viewRef.current = view
  const [blockSizes] = useState(() => (typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => viewRef.current?.requestMeasure())))

  const container = (key: string) => {
    let element = containers.get(key)
    if (!element) {
      element = document.createElement('div')
      element.className = 'cm-block-slot'
      blockSizes?.observe(element)
      containers.set(key, element)
    }
    return element
  }

  useEffect(
    () => () => {
      blockSizes?.disconnect()
      drawn.height -= counted.current.height
      drawn.lines -= counted.current.lines
    },
    [],
  )

  useEffect(() => {
    if (!near) return
    const state = EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        EditorView.lineWrapping,
        EditorState.readOnly.of(true),
        languageSlot.of(languageFor(path)?.support ?? []),
        themeSlot.of(CODE_THEMES[settings.theme]),
        codeViewTheme,
        gitDiff(hunks),
        hiddenLines(hiddenAround(text.split('\n').length, range)),
        blockSlots(container),
        popoverSlot(popoverBox),
        stepHighlight,
        EditorView.domEventHandlers({
          mousedown: event => {
            if (event.button === 0) isDragging.current = true
            return false
          },
        }),
        EditorView.updateListener.of(update => {
          if (update.geometryChanged) rememberHeight()
          if (isDragging.current || !update.selectionSet) return
          if (update.transactions.some(transaction => transaction.isUserEvent('select'))) onSelection.current(selectedLines(update.state), false)
        }),
        extensions,
      ],
    })
    const created = new EditorView({ state, parent: host.current! })
    const endDrag = () => {
      if (!isDragging.current) return
      isDragging.current = false
      onSelection.current(selectedLines(created.state), true)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onPopoverClose.current?.()
    }
    window.addEventListener('mouseup', endDrag)
    popoverBox.addEventListener('keydown', closeOnEscape)
    setView(created)
    onViewRef.current?.(created)
    return () => {
      rememberHeight()
      window.removeEventListener('mouseup', endDrag)
      popoverBox.removeEventListener('keydown', closeOnEscape)
      onViewRef.current?.(undefined)
      created.destroy()
      setView(undefined)
    }
  }, [near, path, text, hunksKey, range?.start, range?.end, extensions])

  useEffect(() => {
    view?.requestMeasure()
  }, [view, settings.size])

  useEffect(() => {
    view?.dispatch({ effects: themeSlot.reconfigure(CODE_THEMES[settings.theme]) })
  }, [view, settings.theme])

  useEffect(() => {
    const language = languageFor(path)
    if (!view || !language || language.support) return
    let live = true
    language.load().then(support => live && view.dispatch({ effects: languageSlot.reconfigure(support) }))
    return () => {
      live = false
    }
  }, [view, path])

  const slotKeys = blocks.map(block => `${block.key}@${block.line}`).join('|')
  useEffect(() => {
    view?.dispatch({ effects: setBlocks.of(blocks.map(({ key, line }) => ({ key, line }))) })
  }, [view, slotKeys])

  useEffect(() => {
    if (!view) return
    const { doc } = view.state
    const effects: StateEffect<unknown>[] = [setHighlight.of(highlight ?? null)]
    if (highlight && highlight.start <= doc.lines) effects.push(EditorView.scrollIntoView(doc.line(highlight.start).from, { y: 'center' }))
    view.dispatch({ effects })
  }, [view, highlight?.start, highlight?.end])

  const popoverLine = popover?.line ?? null
  useEffect(() => {
    view?.dispatch({ effects: setPopover.of(popoverLine) })
  }, [view, popoverLine])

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

  const lineHeight = drawn.lines ? drawn.height / drawn.lines : settings.size * LINE_HEIGHT
  const placeholderHeight = lastHeight.current ?? Math.round(shownLines * lineHeight)

  return (
    <div
      ref={outer}
      className={cn('overflow-hidden rounded-lg border [&_.cm-editor]:max-h-[inherit] [&_.cm-scroller]:overflow-auto', className)}
      style={{ '--code-size': `${settings.size}px`, minHeight: view ? undefined : `${placeholderHeight}px` } as CSSProperties}
    >
      <div ref={host} aria-label={`Code of ${path}`} role="region" />
      {view ? blocks.map(block => createPortal(block.node, container(block.key), block.key)) : null}
      {view && popover ? createPortal(popover.node, popoverBox) : null}
    </div>
  )
}
