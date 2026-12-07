import type { DiffHunk, LineRange } from '@review-assistant/core'
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { Decoration, EditorView, showTooltip, WidgetType, type DecorationSet } from '@codemirror/view'

/** Deleted base lines drawn together, before head line `before`, or after head line `after` at the end of a hunk. */
export type DeletedRun = { before?: number; after?: number; lines: { oldLine: number; text: string }[] }

/** Head lines added by the hunks, and runs of deleted base lines placed among the head lines. */
export const diffMarks = (hunks: readonly DiffHunk[]) => {
  const added: number[] = []
  const deleted: DeletedRun[] = []
  for (const hunk of hunks) {
    let run: DeletedRun['lines'] = []
    let lastHead = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1
    for (const line of hunk.lines) {
      if (line.type === 'delete') {
        run.push({ oldLine: line.oldLine, text: line.text })
        continue
      }
      if (run.length) deleted.push({ before: line.newLine, lines: run })
      run = []
      lastHead = line.newLine
      if (line.type === 'add') added.push(line.newLine)
    }
    if (run.length) deleted.push(lastHead >= 1 ? { after: lastHead, lines: run } : { before: 1, lines: run })
  }
  return { added, deleted }
}

/** Removes `from`..`to` from 1-based inclusive line ranges. */
export const subtractRange = (ranges: readonly LineRange[], from: number, to: number) =>
  ranges.flatMap(range => {
    if (to < range.start || from > range.end) return [range]
    return [...(from > range.start ? [{ start: range.start, end: from - 1 }] : []), ...(to < range.end ? [{ start: to + 1, end: range.end }] : [])]
  })

/** `range` cut to a document of `lineCount` lines, `undefined` when it lies past the end. */
export const clampRange = (range: LineRange, lineCount: number): LineRange | undefined =>
  range.start > lineCount ? undefined : { start: range.start, end: Math.min(range.end, lineCount) }

/** Lines outside `shown`, as ranges to hide in a document of `lineCount` lines. Nothing hidden without `shown`, or when it lies past the end. */
export const hiddenAround = (lineCount: number, shown?: LineRange): LineRange[] => {
  const visible = shown && clampRange(shown, lineCount)
  if (!visible) return []
  return [...(visible.start > 1 ? [{ start: 1, end: visible.start - 1 }] : []), ...(visible.end < lineCount ? [{ start: visible.end + 1, end: lineCount }] : [])]
}

/** Shows the hidden lines `from`..`to`. */
export const revealLines = StateEffect.define<{ from: number; to: number }>()

class HiddenLinesWidget extends WidgetType {
  constructor(readonly range: LineRange) {
    super()
  }
  eq(other: HiddenLinesWidget) {
    return other.range.start === this.range.start && other.range.end === this.range.end
  }
  toDOM(view: EditorView) {
    const count = this.range.end - this.range.start + 1
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'cm-hidden-lines'
    button.textContent = `··· ${count} hidden line${count === 1 ? '' : 's'}`
    button.onmousedown = event => {
      event.preventDefault()
      view.dispatch({ effects: revealLines.of({ from: this.range.start, to: this.range.end }) })
    }
    return button
  }
  ignoreEvent() {
    return false
  }
}

const hiddenDecorations = (state: EditorState, ranges: readonly LineRange[]) => {
  const builder = new RangeSetBuilder<Decoration>()
  for (const range of ranges) {
    builder.add(state.doc.line(range.start).from, state.doc.line(range.end).to, Decoration.replace({ block: true, widget: new HiddenLinesWidget(range) }))
  }
  return builder.finish()
}

const hiddenField = StateField.define<readonly LineRange[]>({
  create: () => [],
  update: (ranges, transaction) =>
    transaction.effects.reduce((next, effect) => (effect.is(revealLines) ? subtractRange(next, effect.value.from, effect.value.to) : next), ranges),
  provide: field => EditorView.decorations.compute([field], state => hiddenDecorations(state, state.field(field))),
})

/** Hides `initial` line ranges behind "N hidden lines" bars; pressing a bar shows its lines. */
export const hiddenLines = (initial: readonly LineRange[]) => hiddenField.init(() => initial)

/** True when line `line` of the view is hidden behind a bar. */
export const isLineHidden = (state: EditorState, line: number) =>
  (state.field(hiddenField, false) ?? []).some(range => line >= range.start && line <= range.end)

class DeletedLinesWidget extends WidgetType {
  constructor(readonly lines: DeletedRun['lines']) {
    super()
  }
  eq(other: DeletedLinesWidget) {
    return other.lines.length === this.lines.length && other.lines.every((line, index) => line.oldLine === this.lines[index].oldLine && line.text === this.lines[index].text)
  }
  toDOM() {
    const block = document.createElement('div')
    block.className = 'cm-deleted-lines'
    block.setAttribute('aria-label', 'Removed lines')
    for (const line of this.lines) {
      const row = document.createElement('div')
      row.className = 'cm-deleted-line'
      const number = document.createElement('span')
      number.className = 'cm-deleted-number'
      number.textContent = String(line.oldLine)
      const text = document.createElement('span')
      text.textContent = line.text
      row.append(number, text)
      block.append(row)
    }
    return block
  }
}

/** Marks added head lines and draws deleted base lines, with their base line numbers, from git's hunks. */
export const gitDiff = (hunks: readonly DiffHunk[]): Extension => {
  const { added, deleted } = diffMarks(hunks)
  return EditorView.decorations.compute([], state => {
    const marks: { at: number; decoration: Decoration }[] = []
    for (const line of added) {
      if (line <= state.doc.lines) marks.push({ at: state.doc.line(line).from, decoration: Decoration.line({ class: 'cm-added-line' }) })
    }
    for (const run of deleted) {
      const widget = new DeletedLinesWidget(run.lines)
      if (run.before !== undefined && run.before <= state.doc.lines) {
        marks.push({ at: state.doc.line(run.before).from, decoration: Decoration.widget({ widget, block: true, side: -1 }) })
      } else if (run.after !== undefined) {
        marks.push({ at: state.doc.line(Math.min(run.after, state.doc.lines)).to, decoration: Decoration.widget({ widget, block: true, side: 1 }) })
      }
    }
    return Decoration.set(
      marks.map(mark => mark.decoration.range(mark.at)),
      true,
    )
  })
}

/** Sets the React blocks drawn under lines, as `{ key, line }` slots. */
export const setBlocks = StateEffect.define<readonly { key: string; line: number }[]>()

class SlotWidget extends WidgetType {
  constructor(
    readonly key: string,
    readonly container: (key: string) => HTMLElement,
  ) {
    super()
  }
  eq(other: SlotWidget) {
    return other.key === this.key
  }
  toDOM() {
    return this.container(this.key)
  }
  ignoreEvent() {
    return true
  }
}

/** Block slots under lines, each filled by the element `container(key)` returns, where React portals render. */
export const blockSlots = (container: (key: string) => HTMLElement) =>
  StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update: (decorations, transaction) => {
      for (const effect of transaction.effects) {
        if (!effect.is(setBlocks)) continue
        const { doc } = transaction.state
        const slots = effect.value
          .filter(slot => slot.line >= 1 && slot.line <= doc.lines)
          .map(slot => Decoration.widget({ widget: new SlotWidget(slot.key, container), block: true, side: 2 }).range(doc.line(slot.line).to))
        return Decoration.set(slots, true)
      }
      return decorations
    },
    provide: field => EditorView.decorations.from(field),
  })

/** Lights head lines `from`..`to` as the active walkthrough step, or none with `null`. */
export const setHighlight = StateEffect.define<LineRange | null>()

const highlightMark = Decoration.line({ class: 'cm-step-line' })

/** The lines of the active walkthrough step, lit. */
export const stepHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (decorations, transaction) => {
    for (const effect of transaction.effects) {
      if (!effect.is(setHighlight)) continue
      const range = effect.value && clampRange(effect.value, transaction.state.doc.lines)
      if (!range) return Decoration.none
      const lines = Array.from({ length: range.end - range.start + 1 }, (_, index) => highlightMark.range(transaction.state.doc.line(range.start + index).from))
      return Decoration.set(lines)
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

/** Floats the popover under head line `line`, or hides it with `null`. */
export const setPopover = StateEffect.define<number | null>()

/**
 * A popover floating over the code under a line, filled by `container`, where a React portal renders.
 * It overlays the following lines without moving them.
 */
export const popoverSlot = (container: HTMLElement) =>
  StateField.define<number | null>({
    create: () => null,
    update: (line, transaction) => transaction.effects.reduce((next, effect) => (effect.is(setPopover) ? effect.value : next), line),
    provide: field =>
      showTooltip.compute([field], state => {
        const line = state.field(field)
        if (line === null || line > state.doc.lines) return null
        return { pos: state.doc.line(line).from, above: false, strictSide: true, arrow: false, create: () => ({ dom: container }) }
      }),
  })

/** Lines covered by the main selection, `undefined` when it is empty. */
export const selectedLines = (state: EditorState): LineRange | undefined => {
  const { from, to, empty } = state.selection.main
  if (empty) return undefined
  const end = state.doc.lineAt(to)
  return { start: state.doc.lineAt(from).number, end: end.from === to && to > from ? end.number - 1 : end.number }
}

/** Look of hidden-line bars, added and deleted lines, and code size from `--code-size`. */
export const codeViewTheme = EditorView.baseTheme({
  '&': { fontSize: 'var(--code-size, 14px)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, monospace', lineHeight: '1.6' },
  '.cm-hidden-lines': {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    font: 'inherit',
    fontSize: '0.85em',
    opacity: '0.7',
    background: 'rgba(127, 127, 127, 0.08)',
    color: 'inherit',
    border: '0',
    padding: '2px 12px',
    cursor: 'pointer',
  },
  '.cm-hidden-lines:hover': { opacity: '1' },
  '.cm-added-line': { background: 'rgba(34, 197, 94, 0.14)', boxShadow: 'inset 3px 0 rgb(34, 197, 94)' },
  '.cm-line.cm-added-line.cm-activeLine': { background: 'rgba(34, 197, 94, 0.26)' },
  '.cm-deleted-lines': { background: 'rgba(244, 63, 94, 0.14)', boxShadow: 'inset 3px 0 rgb(244, 63, 94)', whiteSpace: 'pre-wrap' },
  '.cm-deleted-line': { display: 'flex', gap: '12px', padding: '0 6px' },
  '.cm-step-line': { backgroundColor: 'rgba(250, 204, 21, 0.16) !important', boxShadow: 'inset 3px 0 rgb(250, 204, 21)' },
  '.cm-tooltip.cm-comment-popover': { background: 'transparent', border: 'none', padding: '0', width: 'min(40rem, 90vw)' },
  '.cm-deleted-number': { minWidth: '2.5em', textAlign: 'right', opacity: '0.6', userSelect: 'none' },
})
