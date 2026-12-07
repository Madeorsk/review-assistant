import { read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'
import {
  anchorLabel,
  chunkLines,
  isChunkReviewed,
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

/** Body rows the pane asks for inline; its content scrolls past them. A size the person set wins. */
const PANE_ROWS = 5

/** Opens the review pane, focused so its hotkeys work at once. */
export async function openPane($: EngineInterface) {
  await $.ui.open({ id: 'review-assistant', title: 'Review', focus: true, rows: PANE_ROWS })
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

  const check = (reviewed: boolean) => (reviewed ? '☑' : '☐')
  const focusOn = (focus: PaneView['focus']) => setView(v => ({ ...v, focus, selection: null, composer: null }))
  const target = focusTarget(review, view.focus)
  if (!target || !view.focus) {
    return (
      <Box flexDirection="column">
        {header}
        <Text weight="bold">Review points</Text>
        {rankedPoints(review).map(point => (
          <Button key={`point:${point.id}`} plain onPress={() => focusOn({ kind: 'point', id: point.id })}>
            {`${check(point.reviewed)} #${point.rank} ${point.title} `}
            <Text dimColor>{`${point.chunks.length} chunk${point.chunks.length === 1 ? '' : 's'}`}</Text>
          </Button>
        ))}
        <Text weight="bold">Tests</Text>
        {review.tests.map(test => (
          <Button key={`test:${test.id}`} plain onPress={() => focusOn({ kind: 'test', id: test.id })}>
            {`${VERDICT_MARK[test.verdict]} ${test.title} `}
            <Text dimColor>{test.summary ?? ''}</Text>
          </Button>
        ))}
        <Button key="non-critical" plain dimColor onPress={() => setView(v => ({ ...v, showNonCritical: !v.showNonCritical }))}>
          {`${view.showNonCritical ? '▾' : '▸'} Non-critical files (${review.nonCriticalFiles.length})`}
        </Button>
        {view.showNonCritical
          ? review.nonCriticalFiles.map(file => (
              <Text key={`file:${file}`} dimColor>
                {`  ${file}`}
              </Text>
            ))
          : null}
      </Box>
    )
  }

  const focus = view.focus
  const point = focus.kind === 'point' ? review.points.find(candidate => candidate.id === focus.id) : undefined
  const test = focus.kind === 'test' ? review.tests.find(candidate => candidate.id === focus.id) : undefined
  const active = point ? Math.min(focus.chunk ?? 0, point.chunks.length - 1) : 0
  const chunk = point?.chunks[active]
  const file = chunk?.file ?? target.file
  const needsFile = chunk ? !chunkLines(files, chunk).length : !linesFor(files, target).length
  const fileText = needsFile ? await service.readFileAtHead(file).catch(() => undefined) : undefined
  const lines: CodeLine[] = chunk ? chunkLines(files, chunk, fileText) : linesFor(files, target, fileText)
  const selectable = selectableLines(lines)
  const selection = view.selection ?? initialSelection(selectable)
  const range = selection && selectedRange(selection)
  const goToChunk = (index: number) => setView(v => ({ ...v, focus: { ...focus, chunk: index }, selection: null, composer: null }))
  const threads = chunk ? threadsFor(review, { file, range: chunk.range, title: '' }) : threadsFor(review, target)

  const code = lines.length ? (
    codeView(ui, {
      keyPrefix: 'line',
      path: file,
      lines,
      selection,
      onLine: line => setView(v => ({ ...v, selection: clickLine(v.selection ?? undefined, line) })),
      onMove: delta => setView(v => ({ ...v, selection: moveCursor(v.selection ?? initialSelection(selectable)!, selectable, delta) })),
      onAnchor: () => setView(v => ({ ...v, selection: toggleAnchor(v.selection ?? initialSelection(selectable)!) })),
    })
  ) : (
    <Text dimColor>No code to show for this entry.</Text>
  )

  const composer = view.composer
  const composerPanel =
    composer && (composer.challenge ? test : range)
      ? composerView(ui, {
          rangeLabel: composer.challenge && test ? `test: ${test.title}` : `${file}:${range!.start}-${range!.end}`,
          kind: composer.kind,
          applyNow: composer.applyNow,
          onKind: kind => setView(v => ({ ...v, composer: v.composer && { ...v.composer, kind, applyNow: kind === 'live' && v.composer.applyNow } })),
          onApplyNow: applyNow => setView(v => ({ ...v, composer: v.composer && { ...v.composer, applyNow } })),
          onSubmit: text =>
            act(async () => {
              const comment = { kind: composer.kind, applyNow: composer.applyNow, text }
              if (composer.challenge && test) await service.user.challenge(test.id, comment)
              else await service.user.comment({ anchor: { file, range: range!, snippet: snippetOf(lines, range!) }, ...comment })
              await setView(v => ({ ...v, composer: null }))
            }),
        })
      : null

  return (
    <Box flexDirection="column">
      {header}
      <Box flexDirection="row" gap={2}>
        <Button key="back" hotkey="q" plain onPress={() => focusOn(null)}>
          back
        </Button>
        {point ? (
          <Button key="chunk-reviewed" hotkey="x" onPress={() => act(() => service.user.setChunkReviewed(point.id, active, !isChunkReviewed(point, active)))}>
            {isChunkReviewed(point, active) ? '☑ Chunk reviewed' : '☐ Chunk reviewed'}
          </Button>
        ) : null}
        {point ? (
          <Button key="reviewed" hotkey="a" onPress={() => act(() => service.user.setReviewed(point.id, !point.reviewed))}>
            {point.reviewed ? '☑ Point reviewed' : '☐ Point reviewed'}
          </Button>
        ) : null}
        {point && point.chunks.length > 1 ? (
          <Button key="previous-chunk" hotkey="p" plain onPress={() => goToChunk((active - 1 + point.chunks.length) % point.chunks.length)}>
            previous chunk
          </Button>
        ) : null}
        {point && point.chunks.length > 1 ? (
          <Button key="next-chunk" hotkey="n" plain onPress={() => goToChunk((active + 1) % point.chunks.length)}>
            next chunk
          </Button>
        ) : null}
        {test ? (
          <Button key="verdict-ok" hotkey="o" onPress={() => act(() => service.user.setVerdict(test.id, test.verdict === 'ok' ? 'none' : 'ok'))}>
            {test.verdict === 'ok' ? '✓ OK' : '☐ OK'}
          </Button>
        ) : null}
        {test ? (
          <Button key="challenge" hotkey="h" onPress={() => setView(v => ({ ...v, composer: { kind: 'live', applyNow: false, challenge: true } }))}>
            {test.verdict === 'challenged' ? '⚑ Challenged' : 'Challenge'}
          </Button>
        ) : null}
        {range ? (
          <Button key="comment" hotkey="c" onPress={() => setView(v => ({ ...v, composer: { kind: 'live', applyNow: false } }))}>
            Comment
          </Button>
        ) : null}
      </Box>
      {point ? (
        <Box flexDirection="column">
          <Text weight="bold">{`#${point.rank} ${point.title}`}</Text>
          <Text dimColor>{point.explanation}</Text>
          {point.chunks.map((other, index) => (
            <Box key={`chunk:${index}`} flexDirection="column">
              <Button key={`chunk:${index}`} plain dimColor={index !== active} onPress={() => goToChunk(index)}>
                {`${index === active ? '▾' : '▸'} ${check(isChunkReviewed(point, index))} ${index + 1}/${point.chunks.length} ${other.title} `}
                <Text dimColor>{`${other.file}:${other.range.start}-${other.range.end}`}</Text>
              </Button>
              {index === active ? <Text dimColor>{other.note}</Text> : null}
              {index === active ? code : null}
            </Box>
          ))}
          {point.steps?.length ? <Text weight="bold">Walkthrough</Text> : null}
          {(point.steps ?? []).map((step, index) => (
            <Button
              key={`step:${index}`}
              plain
              onPress={() =>
                setView(v => ({ ...v, focus: { ...focus, chunk: step.chunk }, selection: { anchor: step.lines.start, cursor: step.lines.end }, composer: null }))
              }
            >
              {`${index + 1}. `}
              <Text dimColor>{step.text}</Text>
            </Button>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column">
          <Text>{target.title}</Text>
          {code}
        </Box>
      )}
      {composerPanel}
      {threads.map(thread =>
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
