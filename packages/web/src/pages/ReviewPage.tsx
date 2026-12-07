import { hasVisuals, isChunkReviewed, progress, rankedPoints, type Review, type ReviewFocus } from '@review-assistant/core'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api, useReview, useWorkspace } from '../api.ts'
import { CodeSettings } from '../components/CodeSettings.tsx'
import { FileCard, PeekCard } from '../components/FileCard.tsx'
import { ReviewPoint, type PointItem } from '../components/ReviewPoint.tsx'
import { TestList } from '../components/TestList.tsx'
import { useNavigation } from '../components/useNavigation.ts'

const SECTION_TITLE = 'mt-5 mb-1.5 px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase'

const SHORTCUTS = [
  ['↓ ↑ / j k', 'next, previous item'],
  ['Enter / Space', 'check item or point, OK test'],
  ['t', 'points ↔ tests'],
  ['c', 'comment'],
  ['o', 'OK'],
  ['h', 'challenge'],
] as const

/** Every focusable item of the points in reading order: each point's header, then its chunks and its visuals. */
export const pointItems = (review: Review): ReviewFocus[] =>
  rankedPoints(review).flatMap(point => [
    { kind: 'point' as const, id: point.id },
    ...point.chunks.map((_, chunk) => ({ kind: 'point' as const, id: point.id, chunk })),
    ...(hasVisuals(point) ? [{ kind: 'point' as const, id: point.id, visuals: true }] : []),
  ])

const sameItem = (a: ReviewFocus | null, b: ReviewFocus) => a?.kind === b.kind && a.id === b.id && a.chunk === b.chunk && !!a.visuals === !!b.visuals

/** Whether a point's chunk or visuals item is checked. */
const isItemChecked = (review: Review, item: ReviewFocus) => {
  const point = review.points.find(candidate => candidate.id === item.id)
  if (!point) return false
  return item.chunk !== undefined ? isChunkReviewed(point, item.chunk) : !!point.visualsReviewed
}

/**
 * The point item or test `delta` steps from the focused one, wrapping around; the first one when nothing of that kind is focused.
 * Points step through their header, chunks and visuals.
 */
export const stepFocus = (review: Review, focus: ReviewFocus | null, delta: number): ReviewFocus | null => {
  const items: ReviewFocus[] = focus?.kind === 'test' ? review.tests.map(test => ({ kind: 'test', id: test.id })) : pointItems(review)
  if (!items.length) return focus
  const index = items.findIndex(item => sameItem(focus, item))
  return items[index < 0 ? 0 : (index + delta + items.length) % items.length]
}

/** The first unchecked chunk or visuals listed after `focus`, wrapping around; `undefined` when no other is left. */
export const nextUncheckedItem = (review: Review, focus: ReviewFocus) => {
  const items = pointItems(review)
  const index = items.findIndex(item => sameItem(focus, item))
  return [...items.slice(index + 1), ...items.slice(0, Math.max(index, 0))].find(
    item => (item.chunk !== undefined || item.visuals) && !sameItem(focus, item) && !isItemChecked(review, item),
  )
}

/** The first unreviewed point ranked after `pointId`, wrapping around; `undefined` when every other point is reviewed. */
export const nextUnreviewed = (review: Review, pointId: string) => {
  const points = rankedPoints(review)
  const index = points.findIndex(point => point.id === pointId)
  return [...points.slice(index + 1), ...points.slice(0, Math.max(index, 0))].find(point => !point.reviewed && point.id !== pointId)
}

/** The first test without a verdict listed after `testId`, wrapping around; `undefined` when every other test has one. */
export const nextUnjudged = (review: Review, testId: string) => {
  const index = review.tests.findIndex(test => test.id === testId)
  return [...review.tests.slice(index + 1), ...review.tests.slice(0, Math.max(index, 0))].find(test => test.verdict === 'none' && test.id !== testId)
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLInputElement ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement ||
  (target instanceof Element && !!target.closest('[role="checkbox"]'))

const Progress = ({ label, done, total }: { label: string; done: number; total: number }) => (
  <div className="grid gap-1">
    <div className="flex justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{`${done}/${total}`}</span>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  </div>
)

/**
 * The review of the branch the server runs in: a sidebar with progress, ranked points, tests and non-critical files,
 * and either every point stacked, the focused one standing out, or the tests, or a file, with peek cards under them.
 * Keys: Down/Up (outside code) or j/k step through point headers, chunks and diagrams, or tests; t switches between points and tests;
 * Enter or Space checks the focused chunk, diagram or whole point, or marks the focused test OK, then focuses the next one left; c comments on the focused chunk;
 * o also marks the focused test OK and h challenges it.
 */
export const ReviewPage = () => {
  const { state, reload } = useReview()
  const [focus, setFocus] = useState<ReviewFocus | null>(null)
  const [showNonCritical, setShowNonCritical] = useState(false)
  const [error, setError] = useState<string>()
  const [signal, setSignal] = useState<{ focus: ReviewFocus; count: number }>()
  const workspace = useWorkspace()
  const { navigation, peeks, closePeek } = useNavigation(workspace)

  const act = (action: () => Promise<unknown>) => {
    setError(undefined)
    action()
      .then(reload)
      .catch(failure => setError(failure instanceof Error ? failure.message : String(failure)))
  }

  /** Saves a point's check; checking it moves the focus to the next unreviewed point. */
  const check = (review: Review, pointId: string, checked: boolean) => {
    act(() => api.setReviewed(pointId, checked))
    const next = checked ? nextUnreviewed(review, pointId) : undefined
    if (next) setFocus({ kind: 'point', id: next.id })
  }

  /** Saves a chunk's or the visuals' check; checking moves the focus to the next unchecked item. */
  const checkItem = (review: Review, item: ReviewFocus, checked: boolean) => {
    act(() => api.setReviewed(item.id, checked, item.chunk !== undefined ? { chunk: item.chunk } : { visuals: true }))
    const next = checked ? nextUncheckedItem(review, item) : undefined
    if (next) setFocus(next)
  }

  /** Toggles a test's OK; marking it OK moves the focus to the next test without a verdict. */
  const judge = (review: Review, test: Review['tests'][number]) => {
    const isOk = test.verdict !== 'ok'
    act(() => api.setVerdict(test.id, isOk ? 'ok' : 'none'))
    const next = isOk ? nextUnjudged(review, test.id) : undefined
    if (next) setFocus({ kind: 'test', id: next.id })
  }

  /** Switches between the points and the tests, landing on the first one left to review. */
  const switchView = (review: Review) => {
    if (focus?.kind === 'test') {
      const point = rankedPoints(review).find(candidate => !candidate.reviewed) ?? rankedPoints(review)[0]
      setFocus(point ? { kind: 'point', id: point.id } : null)
      return
    }
    const test = review.tests.find(candidate => candidate.verdict === 'none') ?? review.tests[0]
    if (test) setFocus({ kind: 'test', id: test.id })
  }

  const latest = useRef({ act, check, checkItem, review: state.status === 'ready' ? state.review : undefined })
  latest.current = { act, check, checkItem, review: state.status === 'ready' ? state.review : undefined }
  const stableAct = useCallback((action: () => Promise<unknown>) => latest.current.act(action), [])
  const focusPoint = useCallback((pointId: string) => setFocus({ kind: 'point', id: pointId }), [])
  const checkPoint = useCallback((pointId: string, checked: boolean) => {
    const { review } = latest.current
    if (review) latest.current.check(review, pointId, checked)
  }, [])
  const checkPointItem = useCallback((pointId: string, item: PointItem, checked: boolean) => {
    const { review } = latest.current
    if (review) latest.current.checkItem(review, { kind: 'point', id: pointId, ...item }, checked)
  }, [])

  const keys = useRef<(event: KeyboardEvent) => void>(undefined)
  keys.current = event => {
    if (state.status !== 'ready' || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
    const { review } = state
    const inCode = event.target instanceof Element && !!event.target.closest('.cm-editor')
    const point = focus?.kind === 'point' ? review.points.find(candidate => candidate.id === focus.id) : undefined
    const test = focus?.kind === 'test' ? review.tests.find(candidate => candidate.id === focus.id) : undefined
    const onItem = focus && (focus.chunk !== undefined || focus.visuals)
    const toggle = point
      ? () => (onItem ? checkItem(review, focus!, !isItemChecked(review, focus!)) : check(review, point.id, !point.reviewed))
      : test && (() => judge(review, test))
    const handlers: Record<string, (() => void) | undefined> = {
      j: () => setFocus(stepFocus(review, focus, 1)),
      k: () => setFocus(stepFocus(review, focus, -1)),
      ArrowDown: inCode ? undefined : () => setFocus(stepFocus(review, focus, 1)),
      ArrowUp: inCode ? undefined : () => setFocus(stepFocus(review, focus, -1)),
      Enter: toggle,
      ' ': toggle,
      t: () => switchView(review),
      c: point && (() => setSignal(last => ({ focus: focus!, count: (last?.count ?? 0) + 1 }))),
      o: test && (() => judge(review, test)),
      h: test && (() => setSignal(last => ({ focus: focus!, count: (last?.count ?? 0) + 1 }))),
    }
    const handler = handlers[event.key]
    if (!handler) return
    event.preventDefault()
    handler()
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current?.(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (state.status === 'loading') return <p className="p-6 text-muted-foreground">Loading the review…</p>
  if (state.status === 'missing') return <p className="p-6">{state.message}</p>
  if (state.status === 'error') return <p className="p-6 text-destructive">{`Review unavailable: ${state.message}`}</p>

  const { review, files } = state
  const stats = progress(review)
  const focusedPoint = focus?.kind === 'point' ? review.points.find(point => point.id === focus.id) : undefined
  const focusSignal = signal && signal.focus === focus ? signal.count : undefined
  const counts = { ok: 0, challenged: 0, none: 0 }
  for (const test of review.tests) counts[test.verdict]++

  const peekCards = peeks.length ? (
    <div className="grid gap-4">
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
  ) : null

  const entry = (key: string, isActive: boolean, onClick: () => void, label: ReactNode) => (
    <li key={key}>
      <button
        type="button"
        aria-current={isActive || undefined}
        className={cn('grid w-full gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', isActive && 'bg-line-selected hover:bg-line-selected')}
        onClick={onClick}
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
        <nav className="flex shrink-0 flex-col overflow-y-auto border-b p-3 md:w-85 md:border-r md:border-b-0" aria-label="Review entries">
          <div className="grid gap-2.5 px-2">
            <Progress label="Points reviewed" done={stats.points.done} total={stats.points.total} />
            <Progress label="Tests judged" done={stats.tests.done} total={stats.tests.total} />
          </div>
          <h3 className={SECTION_TITLE}>Review points</h3>
          <ul>
            {rankedPoints(review).map(point => (
              <li key={point.id}>
                <ul>
                  {entry(
                    `point:${point.id}`,
                    focusedPoint?.id === point.id,
                    () => setFocus({ kind: 'point', id: point.id }),
                    <span className="flex gap-2">
                      <span aria-label={point.reviewed ? 'reviewed' : 'not reviewed'}>{point.reviewed ? '☑' : '☐'}</span>
                      <span>{`#${point.rank} ${point.title}`}</span>
                    </span>,
                  )}
                </ul>
                {focusedPoint?.id === point.id && point.chunks.length > 1 ? (
                  <ul className="mb-1 pl-7">
                    {point.chunks.map((chunk, index) =>
                      entry(
                        `chunk:${point.id}:${index}`,
                        focus?.chunk === index,
                        () => setFocus({ kind: 'point', id: point.id, chunk: index }),
                        <span className="text-xs text-muted-foreground">{`${isChunkReviewed(point, index) ? '☑' : '☐'} ${chunk.title}`}</span>,
                      ),
                    )}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
          <h3 className={SECTION_TITLE}>Tests</h3>
          <ul>
            {entry(
              'tests',
              focus?.kind === 'test',
              () => review.tests[0] && setFocus(focus?.kind === 'test' ? focus : { kind: 'test', id: review.tests[0].id }),
              <>
                <span>{`${review.tests.length} tests`}</span>
                <span className="text-xs text-muted-foreground">{`✓ ${counts.ok} OK · ⚑ ${counts.challenged} challenged · ${counts.none} to judge`}</span>
              </>,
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
          {showNonCritical ? (
            <ul>
              {review.nonCriticalFiles.map(file =>
                entry(`file:${file}`, focus?.kind === 'file' && focus.id === file, () => setFocus({ kind: 'file', id: file }), <span className="font-mono text-xs">{file}</span>),
              )}
            </ul>
          ) : null}
          <dl aria-label="Keyboard shortcuts" className="mt-auto grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-2 pt-6 text-xs text-muted-foreground">
            {SHORTCUTS.map(([key, action]) => (
              <div key={key} className="contents">
                <dt>
                  <kbd className="rounded border px-1 font-mono">{key}</kbd>
                </dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
        </nav>
        <main className="flex-1 overflow-y-auto px-6 py-4">
          <div className="grid gap-4">
            {focus?.kind === 'test' ? (
              <TestList focusedTest={focus.id} challengeSignal={focusSignal} onJudge={test => judge(review, test)} review={review} files={files} navigation={navigation} act={act} />
            ) : focus?.kind === 'file' ? (
              <FileCard review={review} file={focus.id} files={files} navigation={navigation} openInEditor={!!workspace?.openInEditor} act={act} />
            ) : (
              <div className="grid gap-24 pb-[50vh]">
                {focus?.kind === 'point' && !focusedPoint ? <p className="text-muted-foreground">This point left the review.</p> : null}
                {focus ? null : <p className="text-muted-foreground">Press j to focus the first point.</p>}
                {rankedPoints(review).map(point => (
                  <div key={point.id} className="grid gap-4">
                    <ReviewPoint
                      point={point}
                      focused={focusedPoint?.id === point.id}
                      onFocus={focusPoint}
                      onCheck={checkPoint}
                      onCheckItem={checkPointItem}
                      focusedChunk={focusedPoint?.id === point.id ? focus?.chunk : undefined}
                      focusedVisuals={focusedPoint?.id === point.id && !!focus?.visuals}
                      commentSignal={focusedPoint?.id === point.id ? focusSignal : undefined}
                      review={review}
                      files={files}
                      navigation={navigation}
                      openInEditor={!!workspace?.openInEditor}
                      act={stableAct}
                    />
                    {focusedPoint?.id === point.id ? peekCards : null}
                  </div>
                ))}
              </div>
            )}
            {focusedPoint ? null : peekCards}
          </div>
        </main>
      </div>
    </div>
  )
}
