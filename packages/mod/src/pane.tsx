import { read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'
import {
  anchorLabel,
  clickLine,
  focusTarget,
  initialSelection,
  linesFor,
  moveCursor,
  progress,
  rankedPoints,
  selectableLines,
  selectedRange,
  snippetOf,
  threadsFor,
  toggleAnchor,
  type CodeLine,
  type DiffFile,
} from '@review-assistant/core'
import type { PaneView } from '../plugin/types/index.d.ts'
import { codeView } from './code-view.tsx'
import { wakeAgent } from './bridge.ts'
import { reviewService } from './services.ts'
import { paneView, reviewRevision, webUrl as webUrlAtom } from './state.ts'
import { composerView, threadView } from './thread-view.tsx'

/** Opens the review pane, focused so its hotkeys work at once. */
export async function openPane($: EngineInterface) {
  await $.ui.open({ id: 'review-assistant', title: 'Review', focus: true })
}

/** Marks the review as changed: every drawing of the pane reloads it. */
export async function refreshPane($: EngineInterface) {
  await update($, reviewRevision, revision => revision + 1)
}

const VERDICT_MARK = { none: '☐', ok: '✓', challenged: '⚑' }

const count = (label: string, { done, total }: { done: number; total: number }) => `${label} ${done}/${total}`

/** Draws the review pane of the session's branch. */
export async function renderPane($: EngineInterface, e: RenderInput & { component: 'Pane' }) {
  const ui = $.ui.resolve(e)
  const { Box, Text, Button, Link } = ui
  const view = await read($, paneView)
  await read($, reviewRevision)
  const service = reviewService($)

  const setView = (change: (view: PaneView) => PaneView) => update($, paneView, change)
  const act = async (action: () => Promise<unknown>) => {
    try {
      await action()
      await refreshPane($)
      await wakeAgent($)
    } catch (error) {
      $.ui.toast(error instanceof Error ? error.message : String(error))
    }
  }

  let review
  let files: DiffFile[] = []
  try {
    review = await service.read()
    if (review) files = await service.readDiff()
  } catch (error) {
    return <Text color="error">{`Review unavailable: ${error instanceof Error ? error.message : String(error)}`}</Text>
  }
  if (!review) return <Text dimColor>No review for this branch. Run /code-review-start to build one.</Text>

  const stats = progress(review)
  const webUrl = await read($, webUrlAtom)
  const header = (
    <Box key="header" flexDirection="row" gap={2}>
      <Text weight="bold">{review.branch}</Text>
      <Text>{`${count('points', stats.points)} · ${count('tests', stats.tests)}`}</Text>
      <Button key="submit-batch" hotkey="s" dimColor={stats.batchable === 0} onPress={() => act(() => service.user.submitBatch())}>
        {`Submit batch (${stats.batchable})`}
      </Button>
      <Button key="refresh" hotkey="r" plain dimColor onPress={() => refreshPane($)}>
        refresh
      </Button>
      {webUrl ? <Link href={webUrl} label="Open in browser" /> : null}
      {webUrl ? <Text dimColor>{webUrl}</Text> : null}
    </Box>
  )

  const target = focusTarget(review, view.focus)
  if (!target) {
    const check = (reviewed: boolean) => (reviewed ? '☑' : '☐')
    return (
      <Box flexDirection="column">
        {header}
        <Text weight="bold">Review points</Text>
        {rankedPoints(review).flatMap(point => [
          <Text key={`point:${point.id}`}>{`${check(point.reviewed)} #${point.rank} ${point.title}`}</Text>,
          ...point.chunks.map((chunk, index) => (
            <Button
              key={`point:${point.id}:${index}`}
              plain
              onPress={() => setView(v => ({ ...v, focus: { kind: 'point', id: point.id, chunk: index }, selection: null, composer: null }))}
            >
              {`  ${chunk.file}:${chunk.range.start}-${chunk.range.end} `}
              <Text dimColor>{chunk.note}</Text>
            </Button>
          )),
        ])}
        <Text weight="bold">Tests</Text>
        {review.tests.map(test => (
          <Button key={`test:${test.id}`} plain onPress={() => setView(v => ({ ...v, focus: { kind: 'test', id: test.id }, selection: null, composer: null }))}>
            {`${VERDICT_MARK[test.verdict]} ${test.title} `}
            <Text dimColor>{test.summary ?? ''}</Text>
          </Button>
        ))}
        <Button key="non-critical" plain dimColor onPress={() => setView(v => ({ ...v, showNonCritical: !v.showNonCritical }))}>
          {`${view.showNonCritical ? '▾' : '▸'} Non-critical files (${review.nonCriticalFiles.length})`}
        </Button>
        {view.showNonCritical
          ? review.nonCriticalFiles.map(file => (
              <Button key={`file:${file}`} plain dimColor onPress={() => setView(v => ({ ...v, focus: { kind: 'file', id: file }, selection: null, composer: null }))}>
                {`  ${file}`}
              </Button>
            ))
          : null}
      </Box>
    )
  }

  const fileText = linesFor(files, target).length ? undefined : await service.readFileAtHead(target.file).catch(() => undefined)
  const lines: CodeLine[] = linesFor(files, target, fileText)
  const selectable = selectableLines(lines)
  const selection = view.selection ?? initialSelection(selectable)
  const range = selection && selectedRange(selection)
  const focus = view.focus!

  return (
    <Box flexDirection="column">
      {header}
      <Box flexDirection="row" gap={2}>
        <Button key="back" hotkey="q" plain onPress={() => setView(v => ({ ...v, focus: null, selection: null, composer: null }))}>
          back
        </Button>
        {focus.kind === 'point' ? (
          <Button key="reviewed" hotkey="x" onPress={() => act(() => service.user.setReviewed(focus.id, !target.reviewed))}>
            {target.reviewed ? '☑ Reviewed' : '☐ Reviewed'}
          </Button>
        ) : null}
        {focus.kind === 'test' ? (
          <Button key="verdict-ok" hotkey="o" onPress={() => act(() => service.user.setVerdict(focus.id, target.verdict === 'ok' ? 'none' : 'ok'))}>
            {target.verdict === 'ok' ? '✓ OK' : '☐ OK'}
          </Button>
        ) : null}
        {range ? (
          <Button key="comment" hotkey="c" onPress={() => setView(v => ({ ...v, composer: v.composer ?? { kind: 'live', applyNow: false } }))}>
            Comment
          </Button>
        ) : null}
      </Box>
      <Text>{target.title}</Text>
      {lines.length ? (
        codeView(ui, {
          keyPrefix: 'line',
          path: target.file,
          lines,
          selection,
          onLine: line => setView(v => ({ ...v, selection: clickLine(v.selection ?? undefined, line) })),
          onMove: delta => setView(v => ({ ...v, selection: moveCursor(v.selection ?? initialSelection(selectable)!, selectable, delta) })),
          onAnchor: () => setView(v => ({ ...v, selection: toggleAnchor(v.selection ?? initialSelection(selectable)!) })),
        })
      ) : (
        <Text dimColor>No code to show for this entry.</Text>
      )}
      {view.composer && range
        ? composerView(ui, {
            rangeLabel: `${target.file}:${range.start}-${range.end}`,
            kind: view.composer.kind,
            applyNow: view.composer.applyNow,
            onKind: kind => setView(v => ({ ...v, composer: { kind, applyNow: kind === 'live' && !!v.composer?.applyNow } })),
            onApplyNow: applyNow => setView(v => ({ ...v, composer: v.composer && { ...v.composer, applyNow } })),
            onSubmit: text =>
              act(async () => {
                await service.user.comment({
                  anchor: { file: target.file, range, snippet: snippetOf(lines, range) },
                  kind: view.composer!.kind,
                  applyNow: view.composer!.applyNow,
                  text,
                })
                await setView(v => ({ ...v, composer: null }))
              }),
          })
        : null}
      {threadsFor(review, target).map(thread =>
        threadView(ui, {
          thread,
          anchor: anchorLabel(review, thread.anchor),
          onReply: text => act(() => service.user.reply(thread.id, text)),
          onValidate: () => act(() => service.user.validate(thread.id)),
          onApplyNow: applyNow => act(() => service.user.setApplyNow(thread.id, applyNow)),
          onSolve: () => act(() => service.user.solve(thread.id)),
        }),
      )}
    </Box>
  )
}
