import { read, update } from 'claude-code'
import type { EngineInterface, On, RenderInput } from 'claude-code'
import { agentTask, anchorLabel, chunkLines, isItemReviewed, isReviewDone, linesFor, otherFiles, progress, snippetOf, type CodeLine, type DiffFile, type LineRange, type Review } from '@review-assistant/core'
import type { PaneComposer, PaneView } from '../plugin/types/index.d.ts'
import { codeRows } from './code-view.tsx'
import { wakeAgent } from './bridge.ts'
import { markdownBlocks, markdownRows } from './markdown-blocks.ts'
import { afterToggle, firstUnchecked, fit, isRowKey, keepInView, paneRows, previewWindow, wrapText, type PaneRow } from './pane-rows.ts'
import { reviewService } from './services.ts'
import { activity as activityAtom, paneView, reviewRevision, webUrl as webUrlAtom } from './state.ts'
import { composerView, threadBadges } from './thread-view.tsx'

const PANE_ID = 'review-assistant'

/** Body rows the pane asks for inline. Inline, the frame fits the tree, so the pane is only that tall while it holds the keys. */
const PANE_ROWS = 40

/** Share of the body's columns the list takes; the preview has the rest. */
const LIST_SHARE = 0.4

/** Rows of the focused pane outside the list and the preview: the header, two footer lines and one spare for a wrapped footer. */
const CHROME_ROWS = 4

/** Rows kept between the cursor and the list window's edges; nearer, the window scrolls. */
const LIST_MARGIN = 3

/** Rows the preview leaves free while it shows Markdown, whose drawn height is only estimated. */
const MARKDOWN_SPARE_ROWS = 2

/** One element of the preview and the rows it takes; a Markdown block's rows are an estimate. */
type PreviewBlock = { node: JSX.Element; rows: number; isMarkdown?: boolean }

/** Whether the pane already asked for its full room since it last took the keys. */
let grownForFocus = false
/** Whether the review shown last was done, `undefined` before one shows: a review getting done while shown is celebrated once. */
let wasDone: boolean | undefined

/** First row of the list window as last drawn: the next drawing moves it only to keep the cursor in view. */
let listStart = 0

/** The review, its diff and the HEAD files read, as of one review revision: drawings within it read nothing again. */
let loaded: { revision: number; review: Review | undefined; files: DiffFile[]; heads: Map<string, Promise<string | undefined>> } | undefined

/** Opens the review pane, focused so the arrows and Enter work at once. */
export async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE_ID, title: 'Review', focus: true, rows: PANE_ROWS })
}

/** Marks the review as changed: every drawing of the pane reloads it. */
export async function refreshPane($: EngineInterface) {
  await update($, reviewRevision, revision => revision + 1)
}

/** Moves the list cursor onto the row the pane's focus ring lands on, so the preview follows the arrows. Closes an open composer. */
export function trackCursor(on: On) {
  on('ui.focus', { requestId: PANE_ID }, async ($, e, next) => {
    const key = e.element
    if (key && isRowKey(key)) await update($, paneView, view => (view.cursor === key ? view : { ...view, cursor: key, previewOffset: 0, composer: null }))
    return next(e)
  })
}

/** Marks are ASCII: the Unicode boxes and ticks have an ambiguous width, so terminals draw them at different sizes. */
const VERDICT_MARK = { none: '[ ]', ok: '[x]', challenged: '[!]' }

const check = (checked: boolean) => (checked ? '[x]' : '[ ]')

const count = (label: string, { done, total }: { done: number; total: number }) => `${label} ${done}/${total}`

type OtherFile = ReturnType<typeof otherFiles>[number]

/** The row's line in the list, indented by depth. `others` are the changed files no point shows. */
const rowLabel = (row: PaneRow, others: readonly OtherFile[]) => {
  switch (row.kind) {
    case 'point': {
      const done = row.point.items.filter((_, index) => isItemReviewed(row.point, index)).length
      return `${check(row.point.reviewed)} #${row.point.rank} ${row.point.title} ${done}/${row.point.items.length}`
    }
    case 'item':
      return `   ${check(isItemReviewed(row.point, row.index))} ${row.index + 1}. ${row.point.items[row.index].title}`
    case 'step': {
      const item = row.point.items[row.index]
      return `        ${row.step + 1}) ${item.kind === 'walkthrough' ? item.steps[row.step].text : ''}`
    }
    case 'thread':
      return `        ${row.thread.status === 'solved' ? '(x)' : '( )'} ${row.thread.messages[0]?.text ?? ''}`
    case 'test':
      return `${VERDICT_MARK[row.test.verdict]} test: ${row.test.title}`
    case 'files':
      return `  Other changed files (${others.length})`
  }
}

/** Where the row sits and one line about it, for the pane while it does not hold the keys. `others` are the changed files no point shows. */
const rowContext = (row: PaneRow, review: Review, others: readonly OtherFile[]): [string, string] => {
  switch (row.kind) {
    case 'point':
      return [`#${row.point.rank} ${row.point.title}`, row.point.explanation]
    case 'item': {
      const item = row.point.items[row.index]
      const detail = 'note' in item && item.note ? item.note : item.kind === 'code' ? `${item.file}:${item.range.start}-${item.range.end}` : item.kind
      return [`#${row.point.rank} ${row.point.title}`, detail]
    }
    case 'step': {
      const item = row.point.items[row.index]
      return [`#${row.point.rank} ${row.point.title} · ${item.title}`, item.kind === 'walkthrough' ? (item.steps[row.step]?.text ?? '') : '']
    }
    case 'thread':
      return [anchorLabel(review, row.thread.anchor), threadBadges(row.thread)]
    case 'test':
      return ['Tests', row.test.summary ?? `${row.test.file}:${row.test.range.start}-${row.test.range.end}`]
    case 'files':
      return ['Other changed files', others.map(file => file.path).join(', ')]
  }
}

/** What Enter does on the row, for the footer. */
const ENTER_LABEL = { point: 'check all', item: 'toggle reviewed', step: 'next step', thread: 'reply', test: 'toggle OK', files: 'nothing' }

/** The code a row shows: a code item, the code item a step points at, a test, or the lines a thread is on. `chunk` keeps to the range alone. */
const codeSource = (row: PaneRow): { file: string; range: LineRange; marked?: LineRange; chunk: boolean } | undefined => {
  if (row.kind === 'item') {
    const item = row.point.items[row.index]
    return item.kind === 'code' ? { file: item.file, range: item.range, chunk: true } : undefined
  }
  if (row.kind === 'step') {
    const walkthrough = row.point.items[row.index]
    const step = walkthrough.kind === 'walkthrough' ? walkthrough.steps[row.step] : undefined
    const item = step && row.point.items[step.item]
    return step && item?.kind === 'code' ? { file: item.file, range: item.range, marked: step.lines, chunk: true } : undefined
  }
  if (row.kind === 'test') return { file: row.test.file, range: row.test.range, chunk: false }
  if (row.kind === 'thread' && 'file' in row.thread.anchor) return { file: row.thread.anchor.file, range: row.thread.anchor.range, marked: row.thread.anchor.range, chunk: false }
  return undefined
}

/**
 * Draws the review pane of the session's branch, as a list beside a preview of its focused row.
 * Held by the keyboard, it fills its room: the arrows walk the list, Enter acts on the row, letters run the footer's actions.
 * Otherwise it shrinks to a few lines. Everything is drawn to fit the room, so the arrows never scroll the body instead.
 */
export async function renderPane($: EngineInterface, e: RenderInput & { component: 'Pane' }) {
  const ui = $.ui.resolve(e)
  const { Box, Text, Button, Link, Input, Markdown } = ui
  const view = await read($, paneView)
  const revision = await read($, reviewRevision)
  const service = reviewService($)

  const setView = (change: (view: PaneView) => PaneView) => update($, paneView, change)
  /** Moves the focus ring onto the element keyed `key`. Best effort: a refused or failed move leaves the ring where it is. */
  const moveFocus = (key: string) => $.ui.focus({ requestId: PANE_ID, key }).catch(() => undefined)
  const act = async (action: () => Promise<unknown>) => {
    try {
      await action()
      await refreshPane($)
      await wakeAgent($)
    } catch (error) {
      $.ui.toast(error instanceof Error ? error.message : String(error))
    }
  }

  if (loaded?.revision !== revision) {
    try {
      const review = await service.read()
      loaded = { revision, review, files: review ? await service.readDiff() : [], heads: new Map() }
    } catch (error) {
      return <Text color="error">{`Review unavailable: ${error instanceof Error ? error.message : String(error)}`}</Text>
    }
  }
  const { review, files, heads } = loaded
  const readHead = (file: string) => {
    if (!heads.has(file)) heads.set(file, service.readFileAtHead(file).catch(() => undefined))
    return heads.get(file)!
  }
  if (!review) return <Text dimColor>No review for this branch. Run /code-review-start to build one.</Text>

  const { bodyColumns, isFocused, placement, scroll } = e.props
  if (!isFocused) grownForFocus = false
  else if (!grownForFocus && placement === 'inline' && scroll.bodyRows < PANE_ROWS) {
    grownForFocus = true
    void $.ui.open({ id: PANE_ID, title: 'Review', rows: PANE_ROWS }).catch(() => undefined)
  }

  const stats = progress(review)
  const isDone = isReviewDone(review)
  const solved = review.threads.filter(thread => thread.status === 'solved').length
  const doneLine = `Review done. ${count('points', stats.points)} reviewed, ${count('tests', stats.tests)} judged, ${solved} threads solved.`
  if (isDone && wasDone === false) $.ui.toast(doneLine)
  wasDone = isDone
  const webUrl = await read($, webUrlAtom)
  const doing = await read($, activityAtom)
  const LINK_LABEL = 'Open in browser'
  const DONE_LABEL = '✓ Review done'
  const headerRoom = bodyColumns - (webUrl ? LINK_LABEL.length + webUrl.length + 4 : 0) - (isDone ? DONE_LABEL.length + 2 : 0)
  const header = (
    <Box key="header" flexDirection="row" gap={2}>
      {isDone ? (
        <Text color="success" weight="bold">
          {DONE_LABEL}
        </Text>
      ) : null}
      <Text weight="bold">{fit(`${review.branch}  ${count('points', stats.points)} · ${count('tests', stats.tests)} · batch ${stats.batchable}`, headerRoom)}</Text>
      {webUrl ? <Link href={webUrl} label={LINK_LABEL} /> : null}
      {webUrl ? <Text dimColor>{webUrl}</Text> : null}
    </Box>
  )

  const rows = paneRows(review, files)
  const others = otherFiles(review, files)
  const cursorIndex = Math.max(
    0,
    rows.findIndex(row => row.key === (rows.some(candidate => candidate.key === view.cursor) ? view.cursor : (firstUnchecked(rows) ?? rows[0]?.key))),
  )
  const cursor = rows[cursorIndex]
  if (!cursor) {
    return (
      <Box flexDirection="column">
        {header}
        <Text dimColor>Nothing to review yet.</Text>
      </Box>
    )
  }

  if (!isFocused) {
    const [where, detail] = rowContext(cursor, review, others)
    return (
      <Box flexDirection="column">
        {header}
        <Text dimColor>{fit(where, bodyColumns) || ' '}</Text>
        <Text>{fit(`> ${rowLabel(cursor, others).trim()}`, bodyColumns)}</Text>
        <Text dimColor>{fit(`  ${detail.replace(/\s+/g, ' ')}`, bodyColumns)}</Text>
        {isDone ? (
          <Text color="success">{fit(doneLine, bodyColumns)}</Text>
        ) : (
          <Text dimColor>{fit('Click here or press ctrl+x tab to review: the arrows move, Enter checks.', bodyColumns)}</Text>
        )}
      </Box>
    )
  }

  const bodyRows = Math.max(1, scroll.bodyRows - CHROME_ROWS)
  const listWidth = Math.max(20, Math.floor(bodyColumns * LIST_SHARE))
  const previewWidth = Math.max(20, bodyColumns - listWidth - 2)

  const moveCursor = async (key: string) => {
    await setView(v => ({ ...v, cursor: key, previewOffset: 0, composer: null }))
    await moveFocus(key)
  }
  const toggle = (key: string, action: () => Promise<unknown>) =>
    act(async () => {
      await action()
      const updated = await service.read()
      if (updated) await moveCursor(afterToggle(paneRows(updated, files), key))
    })
  const openComposer = async (composer: PaneComposer) => {
    await setView(v => ({ ...v, composer }))
    await moveFocus('reply' in composer ? 'reply:text' : 'composer:text')
  }
  const closeComposer = async () => {
    await setView(v => ({ ...v, composer: null }))
    await moveFocus(cursor.key)
  }
  const enter = (row: PaneRow) => {
    if (row.kind === 'point') return toggle(row.key, () => service.user.setReviewed(row.point.id, !row.point.reviewed))
    if (row.kind === 'item') return toggle(row.key, () => service.user.setItemReviewed(row.point.id, row.index, !isItemReviewed(row.point, row.index)))
    if (row.kind === 'test') return toggle(row.key, () => service.user.setVerdict(row.test.id, row.test.verdict === 'ok' ? 'none' : 'ok'))
    if (row.kind === 'thread') return openComposer({ reply: row.thread.id })
    const next = rows[rows.findIndex(candidate => candidate.key === row.key) + 1]
    return next ? moveCursor(next.key) : undefined
  }

  const source = codeSource(cursor)
  const sourceLines = (fileText?: string): CodeLine[] =>
    !source ? [] : source.chunk ? chunkLines(files, source, fileText) : linesFor(files, { file: source.file, range: source.range, title: '' }, fileText)
  let lines = sourceLines()
  if (source && !lines.length) lines = sourceLines(await readHead(source.file))

  const composer = view.composer
  const composerRows = !composer ? 0 : 'reply' in composer ? 6 : 8
  const previewRoom = Math.max(1, bodyRows - composerRows)
  /** Rows left unused under Markdown, whose height is only estimated, so an estimate a bit short does not overflow the pane. */
  const markdownRoom = Math.max(1, previewRoom - MARKDOWN_SPARE_ROWS)

  const text = (key: string, value: string, style: { dim?: boolean; bold?: boolean } = {}): PreviewBlock[] =>
    wrapText(value, previewWidth).map((line, index) => ({
      rows: 1,
      node: (
        <Text key={`${key}:${index}`} dimColor={style.dim} weight={style.bold ? 'bold' : undefined}>
          {line || ' '}
        </Text>
      ),
    }))
  const blank = (key: string): PreviewBlock[] => [{ rows: 1, node: <Text key={key}> </Text> }]
  /** Markdown drawn block by block, a blank row between blocks. A block too tall to show whole is drawn as plain text, which scrolls by line. */
  const markdown = (key: string, source: string): PreviewBlock[] =>
    markdownBlocks(source).flatMap((block, index) => {
      const rows = markdownRows(block, previewWidth)
      const drawn = rows > markdownRoom ? text(`${key}:${index}`, block) : [{ rows, isMarkdown: true, node: <Markdown key={`${key}:${index}`} text={block} /> }]
      return index ? [...blank(`${key}:${index}:gap`), ...drawn] : drawn
    })
  const code: PreviewBlock[] = source
    ? lines.length
      ? codeRows(ui, { keyPrefix: 'preview:code', path: source.file, lines, marked: source.marked }).map(node => ({ rows: 1, node }))
      : text('preview:none', 'No code to show.', { dim: true })
    : []

  const preview: PreviewBlock[] = (() => {
    switch (cursor.kind) {
      case 'point':
        return [
          ...text('preview:title', `#${cursor.point.rank} ${cursor.point.title}`, { bold: true }),
          ...text('preview:explanation', cursor.point.explanation),
          ...blank('preview:gap'),
          ...cursor.point.items.flatMap((item, index) =>
            text(`preview:item:${index}`, `${check(isItemReviewed(cursor.point, index))} ${index + 1}. ${item.title}`, { dim: isItemReviewed(cursor.point, index) }),
          ),
        ]
      case 'item': {
        const item = cursor.point.items[cursor.index]
        const body =
          item.kind === 'code'
            ? code
            : item.kind === 'text'
              ? markdown('preview:markdown', item.markdown)
              : item.kind === 'walkthrough'
                ? item.steps.flatMap((step, index) => text(`preview:step:${index}`, `${index + 1}) ${step.text}`))
                : text('preview:visual', `${item.kind === 'image' ? `Image ${item.path}` : 'Diagram'}: open the web view to see it.`, { dim: true })
        return [
          ...text('preview:title', item.title, { bold: true }),
          ...(item.kind === 'code' ? text('preview:place', `${item.file}:${item.range.start}-${item.range.end}`, { dim: true }) : []),
          ...('note' in item && item.note ? text('preview:note', item.note) : []),
          ...blank('preview:gap'),
          ...body,
        ]
      }
      case 'step': {
        const walkthrough = cursor.point.items[cursor.index]
        const steps = walkthrough.kind === 'walkthrough' ? walkthrough.steps : []
        return [
          ...text('preview:title', `${walkthrough.title} · step ${cursor.step + 1}/${steps.length}`, { bold: true }),
          ...text('preview:step', steps[cursor.step]?.text ?? ''),
          ...blank('preview:gap'),
          ...code,
        ]
      }
      case 'thread':
        return [
          ...text('preview:title', `${anchorLabel(review, cursor.thread.anchor)} · ${threadBadges(cursor.thread)}`, { dim: true }),
          ...cursor.thread.messages.flatMap(message => [
            ...blank(`preview:message:${message.id}:gap`),
            ...text(`preview:message:${message.id}:author`, `${message.author}:`, { bold: true }),
            ...markdown(`preview:message:${message.id}`, message.text),
          ]),
          ...(agentTask(cursor.thread)
            ? text('preview:task', `${agentTask(cursor.thread) === 'fixing' ? 'Claude is applying the fix...' : 'Claude is answering...'}${doing ? ` ${doing}` : ''}`, { dim: true })
            : []),
          ...blank('preview:gap'),
          ...code,
        ]
      case 'test':
        return [
          ...text('preview:title', cursor.test.title, { bold: true }),
          ...(cursor.test.summary ? text('preview:summary', cursor.test.summary) : []),
          ...blank('preview:gap'),
          ...code,
        ]
      case 'files':
        return [
          ...text('preview:title', 'Other changed files', { bold: true }),
          ...text('preview:hint', 'No review point shows these files. Open the web view to read their changes.', { dim: true }),
          ...blank('preview:gap'),
          ...others.flatMap(file =>
            text(
              `preview:file:${file.path}`,
              [file.path, `+${file.added} -${file.deleted}`, file.status !== 'modified' && file.status, !file.isNonCritical && 'not covered'].filter(Boolean).join(' · '),
            ),
          ),
        ]
    }
  })()

  const commentRange = source && (source.marked ?? source.range)
  const composerPanel = !composer ? null : 'reply' in composer ? (
    <Box key="reply:box" flexDirection="column" borderStyle="round" paddingX={1}>
      <Input
        key="reply:text"
        placeholder="Reply"
        submitLabel="Send"
        rows={2}
        onSubmit={value =>
          value.trim() &&
          act(async () => {
            await service.user.reply(composer.reply, value)
            await closeComposer()
          })
        }
      />
      <Button key="reply:cancel" dimColor onPress={closeComposer}>
        Cancel
      </Button>
    </Box>
  ) : (
    composerView(ui, {
      rangeLabel: composer.challenge && cursor.kind === 'test' ? `test: ${cursor.test.title}` : source && commentRange ? `${source.file}:${commentRange.start}-${commentRange.end}` : '',
      kind: composer.kind,
      applyNow: composer.applyNow,
      onKind: kind => setView(v => ({ ...v, composer: v.composer && !('reply' in v.composer) ? { ...v.composer, kind, applyNow: kind === 'live' && v.composer.applyNow } : v.composer })),
      onApplyNow: applyNow => setView(v => ({ ...v, composer: v.composer && !('reply' in v.composer) ? { ...v.composer, applyNow } : v.composer })),
      onSubmit: value =>
        act(async () => {
          const comment = { kind: composer.kind, applyNow: composer.applyNow, text: value }
          if (composer.challenge && cursor.kind === 'test') await service.user.challenge(cursor.test.id, comment)
          else if (source && commentRange) await service.user.comment({ anchor: { file: source.file, range: commentRange, snippet: snippetOf(lines, commentRange) }, ...comment })
          await closeComposer()
        }),
      onCancel: closeComposer,
    })
  )
  const shown = previewWindow(preview, view.previewOffset, previewRoom, MARKDOWN_SPARE_ROWS)
  const scrollStep = Math.max(1, Math.floor(shown.blocks.length / 2))
  const scrollPreview = (by: number) => setView(v => ({ ...v, previewOffset: Math.max(0, Math.min(shown.offset + by, shown.lastOffset)) }))

  listStart = keepInView(listStart, cursorIndex, rows.length, bodyRows, LIST_MARGIN)
  const canComment = cursor.kind === 'test' || ((cursor.kind === 'item' || cursor.kind === 'step') && !!source)
  const thread = cursor.kind === 'thread' && cursor.thread.status !== 'solved' ? cursor.thread : undefined

  return (
    <Box flexDirection="column">
      {header}
      <Box flexDirection="row" gap={2}>
        <Box flexDirection="column" width={listWidth}>
          {rows.slice(listStart, listStart + bodyRows).map(row => (
            <Button
              key={row.key}
              plain
              dimColor={row.kind === 'thread' && row.thread.status === 'solved'}
              autoFocus={row.key === cursor.key ? true : undefined}
              onPress={() => enter(row)}
            >
              {fit(rowLabel(row, others), listWidth)}
            </Button>
          ))}
        </Box>
        <Box flexDirection="column" width={previewWidth}>
          {composerPanel}
          {shown.blocks.map(block => block.node)}
        </Box>
      </Box>
      <Box flexDirection="row" gap={2}>
        <Text dimColor>{`enter: ${ENTER_LABEL[cursor.kind]}`}</Text>
        {canComment ? (
          <Button
            key="comment"
            hotkey="c"
            plain
            onPress={() => openComposer(cursor.kind === 'test' ? { kind: 'live', applyNow: false, challenge: true } : { kind: 'live', applyNow: false })}
          >
            {cursor.kind === 'test' ? (cursor.test.verdict === 'challenged' ? 'challenge again' : 'challenge') : 'comment'}
          </Button>
        ) : null}
        {thread?.status === 'proposed' ? (
          <Button key="validate" hotkey="v" plain onPress={() => act(() => service.user.validate(thread.id))}>
            validate proposal
          </Button>
        ) : null}
        {thread?.kind === 'live' ? (
          <Button key="apply-now" hotkey="a" plain onPress={() => act(() => service.user.setApplyNow(thread.id, !thread.applyNow))}>
            {thread.applyNow ? 'wait for validation' : 'apply now'}
          </Button>
        ) : null}
        {thread ? (
          <Button key="solve" hotkey="x" plain onPress={() => act(() => service.user.solve(thread.id))}>
            {thread.status === 'draft' ? 'discard' : 'resolve'}
          </Button>
        ) : null}
      </Box>
      <Box flexDirection="row" gap={2}>
        <Button key="first-unchecked" hotkey="u" plain dimColor onPress={() => moveCursor(firstUnchecked(rows) ?? cursor.key)}>
          first unchecked
        </Button>
        <Button key="submit-batch" hotkey="s" plain dimColor onPress={() => act(() => service.user.submitBatch())}>
          {`submit batch (${stats.batchable})`}
        </Button>
        <Button key="preview-down" hotkey="j" plain dimColor onPress={() => scrollPreview(scrollStep)}>
          preview down
        </Button>
        <Button key="preview-up" hotkey="k" plain dimColor onPress={() => scrollPreview(-scrollStep)}>
          preview up
        </Button>
        <Button key="refresh" hotkey="r" plain dimColor onPress={() => refreshPane($)}>
          refresh
        </Button>
      </Box>
    </Box>
  )
}
