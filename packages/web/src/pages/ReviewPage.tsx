import {
  anchorLabel,
  focusTarget,
  linesFor,
  progress,
  rankedPoints,
  selectedRange,
  snippetOf,
  threadsFor,
  type DiffFile,
  type LineSelection,
  type Review,
  type ReviewFocus,
} from '@review-assistant/core'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api, useFileText, useReview, useWorkspace } from '../api.ts'
import { Check } from '../components/Check.tsx'
import { CodeSettings } from '../components/CodeSettings.tsx'
import { DiffView } from '../components/DiffView.tsx'
import { PeekCard } from '../components/PeekCard.tsx'
import { ReviewPoint } from '../components/ReviewPoint.tsx'
import { Composer, ThreadView } from '../components/ThreadView.tsx'
import { useNavigation } from '../components/useNavigation.ts'

const VERDICT_MARK = { none: '☐', ok: '✓', challenged: '⚑' }

const SECTION_TITLE = 'mt-4 mb-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase first:mt-0'

const sameFocus = (a: ReviewFocus | null, b: ReviewFocus) => a?.kind === b.kind && a.id === b.id && a.chunk === b.chunk

const Detail = ({ review, files, focus, act }: { review: Review; files: DiffFile[]; focus: ReviewFocus; act: (action: () => Promise<unknown>) => void }) => {
  const [selection, setSelection] = useState<LineSelection>()
  useEffect(() => setSelection(undefined), [focus.kind, focus.id, focus.chunk])
  const target = focusTarget(review, focus)
  const needsFile = !!target?.range && !linesFor(files, target).length
  const fileText = useFileText(needsFile ? target?.file : undefined, review.head)
  if (!target) return <p className="text-muted-foreground">This entry left the review.</p>

  const lines = linesFor(files, target, fileText)
  const range = selection && selectedRange(selection)

  return (
    <section className="grid gap-3">
      <header className="flex items-baseline gap-4">
        <h2 className="text-base font-semibold">{target.title}</h2>
        {focus.kind === 'test' ? (
          <Check label="OK" checked={target.verdict === 'ok'} onChange={checked => act(() => api.setVerdict(focus.id, checked ? 'ok' : 'none'))} />
        ) : null}
      </header>
      {lines.length ? (
        <DiffView
          path={target.file}
          lines={lines}
          selection={selection}
          onSelectionChange={setSelection}
          composer={
            range ? (
              <Composer
                rangeLabel={`${target.file}:${range.start}-${range.end}`}
                onSubmit={comment =>
                  act(async () => {
                    await api.comment({ anchor: { file: target.file, range, snippet: snippetOf(lines, range) }, ...comment })
                    setSelection(undefined)
                  })
                }
              />
            ) : undefined
          }
        />
      ) : (
        <p className="text-muted-foreground">No code to show for this entry.</p>
      )}
      {threadsFor(review, target).map(thread => (
        <ThreadView
          key={thread.id}
          thread={thread}
          anchor={anchorLabel(review, thread.anchor)}
          onReply={text => act(() => api.reply(thread.id, text))}
          onValidate={() => act(() => api.validate(thread.id))}
          onApplyNow={applyNow => act(() => api.setApplyNow(thread.id, applyNow))}
          onSolve={() => act(() => api.solve(thread.id))}
        />
      ))}
    </section>
  )
}

/** The review of the branch the server runs in: review points, tests, non-critical files, and the focused entry's code and threads. */
export const ReviewPage = () => {
  const { state, reload } = useReview()
  const [focus, setFocus] = useState<ReviewFocus | null>(null)
  const [showNonCritical, setShowNonCritical] = useState(false)
  const [error, setError] = useState<string>()
  const workspace = useWorkspace()
  const { navigation, peeks, closePeek } = useNavigation(workspace)

  const act = (action: () => Promise<unknown>) => {
    setError(undefined)
    action()
      .then(reload)
      .catch(failure => setError(failure instanceof Error ? failure.message : String(failure)))
  }

  if (state.status === 'loading') return <p className="p-6 text-muted-foreground">Loading the review…</p>
  if (state.status === 'missing') return <p className="p-6">{state.message}</p>
  if (state.status === 'error') return <p className="p-6 text-destructive">{`Review unavailable: ${state.message}`}</p>

  const { review, files } = state
  const stats = progress(review)
  const focusedPoint = focus?.kind === 'point' ? review.points.find(point => point.id === focus.id) : undefined
  const entry = (key: ReviewFocus, label: ReactNode) => (
    <li key={`${key.kind}:${key.id}:${key.chunk ?? ''}`}>
      <button
        type="button"
        className={cn('grid w-full gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', sameFocus(focus, key) && 'bg-line-selected hover:bg-line-selected')}
        onClick={() => setFocus(key)}
      >
        {label}
      </button>
    </li>
  )

  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-4 border-b px-4 py-2.5 text-sm">
        <strong>{review.branch}</strong>
        <span>{`points ${stats.points.done}/${stats.points.total} · tests ${stats.tests.done}/${stats.tests.total}`}</span>
        <Button type="button" size="sm" disabled={stats.batchable === 0} onClick={() => act(api.submitBatch)}>
          {`Submit batch (${stats.batchable})`}
        </Button>
        <span className="text-xs text-muted-foreground">Live comments wake the agent only while the Claude Code mod runs.</span>
        <span className="ml-auto">
          <CodeSettings />
        </span>
      </header>
      {error ? (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="shrink-0 overflow-y-auto border-b p-3 md:w-85 md:border-r md:border-b-0" aria-label="Review entries">
          <h3 className={SECTION_TITLE}>Review points</h3>
          <ul>
            {rankedPoints(review).map(point => (
              <li key={`point:${point.id}`} className="mb-1">
                <span className="px-2 text-sm font-medium">{`${point.reviewed ? '☑' : '☐'} #${point.rank} ${point.title}`}</span>
                <ul className="pl-3">
                  {point.chunks.map((chunk, index) =>
                    entry(
                      { kind: 'point', id: point.id, chunk: index },
                      <>
                        <span>{`${chunk.file}:${chunk.range.start}-${chunk.range.end}`}</span>
                        <span className="text-xs text-muted-foreground">{chunk.note}</span>
                      </>,
                    ),
                  )}
                </ul>
              </li>
            ))}
          </ul>
          <h3 className={SECTION_TITLE}>Tests</h3>
          <ul>
            {review.tests.map(test =>
              entry(
                { kind: 'test', id: test.id },
                <>
                  <span>{`${VERDICT_MARK[test.verdict]} ${test.title}`}</span>
                  {test.summary ? <span className="text-xs text-muted-foreground">{test.summary}</span> : null}
                </>,
              ),
            )}
          </ul>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-3 w-full justify-start"
            aria-expanded={showNonCritical}
            onClick={() => setShowNonCritical(shown => !shown)}
          >
            {`${showNonCritical ? '▾' : '▸'} Non-critical files (${review.nonCriticalFiles.length})`}
          </Button>
          {showNonCritical ? <ul>{review.nonCriticalFiles.map(file => entry({ kind: 'file', id: file }, <span>{file}</span>))}</ul> : null}
        </nav>
        <main className="flex-1 overflow-y-auto px-6 py-4">
          <div className="grid gap-4">
            {focusedPoint ? (
              <ReviewPoint
                point={focusedPoint}
                focusedChunk={focus?.chunk}
                review={review}
                files={files}
                navigation={navigation}
                openInEditor={!!workspace?.openInEditor}
                act={act}
              />
            ) : focus ? (
              <Detail review={review} files={files} focus={focus} act={act} />
            ) : (
              <p className="text-muted-foreground">Pick a review point, a test or a file.</p>
            )}
            {peeks.map(file => (
              <PeekCard
                key={file}
                review={review}
                file={file}
                files={files}
                navigation={navigation}
                openInEditor={!!workspace?.openInEditor}
                onClose={() => closePeek(file)}
                act={act}
              />
            ))}
          </div>
        </main>
      </div>
    </div>
  )
}
