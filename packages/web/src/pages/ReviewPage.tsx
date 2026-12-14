import { isItemReviewed, otherFiles, progress, rankedPoints, type Review, type ReviewFocus } from '@review-assistant/core'
import { ChevronRight, Circle, CircleCheck } from 'lucide-react'
import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useFinale } from '@/lib/finale'
import { holdCurrentInView } from '@/lib/scroll'
import { cn } from '@/lib/utils'
import { api, useReview, useWorkspace } from '../api.ts'
import { BrandApprove, BrandLoader, BrandMark } from '../components/Brand.tsx'
import { CodeSettings } from '../components/CodeSettings.tsx'
import { PeekCard } from '../components/FileCard.tsx'
import { OtherFiles } from '../components/OtherFiles.tsx'
import { ReviewDone } from '../components/ReviewDone.tsx'
import { ReviewPoint } from '../components/ReviewPoint.tsx'
import { TestList } from '../components/TestList.tsx'
import { ThemeSwitch } from '../components/ThemeSwitch.tsx'
import { useNavigation } from '../components/useNavigation.ts'

const SECTION_TITLE = 'mt-8 mb-2 px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase'

const SHORTCUTS = [
  ['↓ ↑ / j k', 'next, previous item'],
  ['Enter / Space', 'check item or point, OK test'],
  ['t', 'points ↔ tests'],
  ['u', 'first unchecked'],
  ['c', 'comment'],
  ['o', 'OK'],
  ['h', 'challenge'],
] as const

/** Every focusable entry of the points in reading order: each point's header, then its items. */
export const pointItems = (review: Review): ReviewFocus[] =>
  rankedPoints(review).flatMap(point => [{ kind: 'point' as const, id: point.id }, ...point.items.map((_, item) => ({ kind: 'point' as const, id: point.id, item }))])

const sameItem = (a: ReviewFocus | null, b: ReviewFocus) => a?.kind === b.kind && a.id === b.id && a.item === b.item

/** Whether a point's item is checked. */
const isItemChecked = (review: Review, focus: ReviewFocus) => {
  const point = review.points.find(candidate => candidate.id === focus.id)
  return !!point && focus.item !== undefined && isItemReviewed(point, focus.item)
}

/**
 * The point entry or test `delta` steps from the focused one, staying on the first or last one at the ends;
 * the first one when nothing of that kind is focused. Points step through their header, then their items.
 */
export const stepFocus = (review: Review, focus: ReviewFocus | null, delta: number): ReviewFocus | null => {
  const items: ReviewFocus[] = focus?.kind === 'test' ? review.tests.map(test => ({ kind: 'test', id: test.id })) : pointItems(review)
  if (!items.length) return focus
  const index = items.findIndex(item => sameItem(focus, item))
  return items[index < 0 ? 0 : Math.min(items.length - 1, Math.max(0, index + delta))]
}

/** The first unchecked item listed after `focus`, wrapping around; `undefined` when no other is left. */
export const nextUncheckedItem = (review: Review, focus: ReviewFocus) => {
  const items = pointItems(review)
  const index = items.findIndex(item => sameItem(focus, item))
  return [...items.slice(index + 1), ...items.slice(0, Math.max(index, 0))].find(
    item => item.item !== undefined && !sameItem(focus, item) && !isItemChecked(review, item),
  )
}

/** The first unchecked item in reading order, never a point's header, else the first test without a verdict; `undefined` when all are done. */
export const firstUnchecked = (review: Review): ReviewFocus | undefined => {
  const item = pointItems(review).find(entry => entry.item !== undefined && !isItemChecked(review, entry))
  if (item) return item
  const test = review.tests.find(candidate => candidate.verdict === 'none')
  return test && { kind: 'test', id: test.id }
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

/** A round check, filled once `done`. */
const StatusIcon = ({ done, label, small }: { done: boolean; label?: string; small?: boolean }) => {
  const Icon = done ? CircleCheck : Circle
  return (
    <Icon
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('shrink-0', small ? 'mt-px size-3.5' : 'mt-0.5 size-4', done ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground/50')}
    />
  )
}

/** A file path in small monospace that wraps after its slashes, and inside a name only when one is too long for the line. */
const FilePath = ({ path }: { path: string }) => (
  <span className="font-mono text-xs [overflow-wrap:anywhere]">
    {path.split('/').map((part, index, parts) => (
      <Fragment key={index}>
        {part}
        {index < parts.length - 1 ? (
          <>
            /<wbr />
          </>
        ) : null}
      </Fragment>
    ))}
  </span>
)

/** A labelled progress bar. With `shine`, a light runs along it once, after `shineDelay` seconds. */
const Progress = ({ label, done, total, shine = false, shineDelay = 0 }: { label: string; done: number; total: number; shine?: boolean; shineDelay?: number }) => (
  <div className="grid gap-1">
    <div className="flex justify-between text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{`${done}/${total}`}</span>
    </div>
    <div className={cn('relative h-1.5 overflow-hidden rounded-full bg-muted', shine && 'progress-sheen')} style={{ '--sheen-delay': `${shineDelay}s` } as CSSProperties}>
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  </div>
)

/**
 * The review of the branch the server runs in: a sidebar with progress, ranked points, tests and non-critical files,
 * and either every point stacked, the focused one standing out, or the tests, or a file, with peek cards under them.
 * Keys: Down/Up (outside code) or j/k step through point headers and their items, or tests; t switches between points and tests;
 * u focuses the first unchecked item, never a point header, or the first test left to judge once every item is checked;
 * Enter or Space checks the focused item or whole point, or marks the focused test OK, then focuses the next one left; c comments on the focused code item;
 * o also marks the focused test OK and h challenges it.
 */
export const ReviewPage = () => {
  const { state, reload } = useReview()
  const [focus, setFocus] = useState<ReviewFocus | null>(null)
  /** Bumped by each press in the sidebar, so a press on the entry already focused scrolls to it again. */
  const [revealSignal, setRevealSignal] = useState(0)
  const [showOtherFiles, setShowOtherFiles] = useState(false)
  const [error, setError] = useState<string>()
  const [signal, setSignal] = useState<{ focus: ReviewFocus; count: number }>()
  const workspace = useWorkspace()
  const { navigation, peeks, closePeek } = useNavigation(workspace)
  const finale = useFinale(state.status === 'ready' ? state.review : undefined)
  const showsDone = finale.isDone && finale.stage === 'done'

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

  /** Saves an item's check; checking moves the focus to the next unchecked item. */
  const checkItem = (review: Review, item: ReviewFocus, checked: boolean) => {
    act(() => api.setReviewed(item.id, checked, item.item))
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
  const focusPoint = useCallback((pointId: string, item?: number) => setFocus({ kind: 'point', id: pointId, item }), [])
  const checkPoint = useCallback((pointId: string, checked: boolean) => {
    const { review } = latest.current
    if (review) latest.current.check(review, pointId, checked)
  }, [])
  const checkPointItem = useCallback((pointId: string, item: number, checked: boolean) => {
    const { review } = latest.current
    if (review) latest.current.checkItem(review, { kind: 'point', id: pointId, item }, checked)
  }, [])

  const keys = useRef<(event: KeyboardEvent) => void>(undefined)
  keys.current = event => {
    if (state.status !== 'ready' || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return
    const { review } = state
    const inCode = event.target instanceof Element && !!event.target.closest('.cm-editor')
    const point = focus?.kind === 'point' ? review.points.find(candidate => candidate.id === focus.id) : undefined
    const test = focus?.kind === 'test' ? review.tests.find(candidate => candidate.id === focus.id) : undefined
    const onItem = focus?.item !== undefined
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
      u: () => {
        const next = firstUnchecked(review)
        if (next) setFocus(next)
      },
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

  if (state.status === 'loading')
    return (
      <div role="status" className="grid h-screen place-content-center justify-items-center gap-5 text-muted-foreground">
        <BrandLoader className="size-16 text-primary" />
        Loading the review…
      </div>
    )
  if (state.status === 'missing' || state.status === 'error')
    return (
      <div className="grid h-screen place-content-center justify-items-center gap-5 px-6 text-center">
        <BrandMark className="size-14 text-primary" />
        <p className={cn('max-w-md', state.status === 'error' && 'text-destructive')}>
          {state.status === 'error' ? `Review unavailable: ${state.message}` : state.message}
        </p>
      </div>
    )

  const { review, files } = state
  const stats = progress(review)
  const focusedPoint = focus?.kind === 'point' ? review.points.find(point => point.id === focus.id) : undefined
  const focusSignal = signal && signal.focus === focus ? signal.count : undefined
  const counts = { ok: 0, challenged: 0, none: 0 }
  for (const test of review.tests) counts[test.verdict]++
  const others = otherFiles(review, files)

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

  const entry = (key: string, isActive: boolean, onClick: () => void, label: ReactNode, className?: string, name?: string) => (
    <li key={key}>
      <button
        type="button"
        aria-label={name}
        aria-current={isActive || undefined}
        data-scan
        className={cn(
          'relative w-full rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted/60',
          isActive && 'bg-muted font-medium before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary hover:bg-muted',
          className,
        )}
        onClick={() => {
          onClick()
          setRevealSignal(count => count + 1)
        }}
      >
        {label}
      </button>
    </li>
  )

  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-4 border-b px-6 py-3.5 text-sm">
        <span className="flex items-center gap-2.5">
          {showsDone ? <BrandApprove play={finale.celebrates} className="size-6 text-primary" /> : <BrandMark className="size-6 text-primary" />}
          <strong>{review.branch}</strong>
        </span>
        <span>{`points ${stats.points.done}/${stats.points.total} · tests ${stats.tests.done}/${stats.tests.total}`}</span>
        <Button type="button" size="sm" disabled={stats.batchable === 0} onClick={() => act(api.submitBatch)}>
          {`Submit batch (${stats.batchable})`}
        </Button>
        <span className="text-xs text-muted-foreground">Live comments wake the agent only while the Claude Code mod runs.</span>
        <span className="ml-auto flex items-center gap-4">
          <CodeSettings />
          <ThemeSwitch />
        </span>
      </header>
      {error ? (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="flex shrink-0 flex-col overflow-y-auto border-b bg-sidebar px-4 py-6 md:w-85 md:border-r md:border-b-0" aria-label="Review entries">
          <div className="grid gap-2.5 px-2">
            <Progress label="Points reviewed" done={stats.points.done} total={stats.points.total} shine={finale.celebrates} />
            <Progress label="Tests judged" done={stats.tests.done} total={stats.tests.total} shine={finale.celebrates} shineDelay={0.15} />
          </div>
          <h3 className={SECTION_TITLE}>Review points</h3>
          <ul className="grid gap-0.5">
            {rankedPoints(review).map(point => {
              const isFocused = focusedPoint?.id === point.id
              const checkedItems = point.items.filter((_, index) => isItemReviewed(point, index)).length
              return (
                <li key={point.id}>
                  <ul>
                    {entry(
                      `point:${point.id}`,
                      isFocused && focus?.item === undefined,
                      () => setFocus({ kind: 'point', id: point.id }),
                      <span className="flex items-start gap-2.5">
                        <StatusIcon done={point.reviewed} label={point.reviewed ? 'reviewed' : 'not reviewed'} />
                        <span className="w-5 shrink-0 pt-px text-right font-mono text-xs leading-5 text-muted-foreground tabular-nums">{point.rank}</span>
                        <span className={cn('min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]', point.reviewed && !isFocused && 'text-muted-foreground')}>{point.title}</span>
                        {point.items.length > 1 ? (
                          <span className="shrink-0 pt-px text-[11px] leading-5 text-muted-foreground tabular-nums">{`${checkedItems}/${point.items.length}`}</span>
                        ) : null}
                      </span>,
                      isFocused ? 'bg-muted/60' : undefined,
                      `#${point.rank} ${point.title}`,
                    )}
                  </ul>
                  {isFocused && point.items.length > 1 ? (
                    <ul className="mt-0.5 mb-2 ml-[1.15rem] grid gap-px border-l pl-2">
                      {point.items.map((item, index) =>
                        entry(
                          `item:${point.id}:${index}`,
                          focus?.item === index,
                          () => setFocus({ kind: 'point', id: point.id, item: index }),
                          <span className="flex items-start gap-2 text-xs">
                            <StatusIcon done={isItemReviewed(point, index)} small />
                            <span className={cn('min-w-0 [overflow-wrap:anywhere]', focus?.item !== index && 'text-muted-foreground')}>{item.title}</span>
                          </span>,
                          'py-1',
                        ),
                      )}
                    </ul>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <h3 className={SECTION_TITLE}>Tests</h3>
          <ul>
            {entry(
              'tests',
              focus?.kind === 'test',
              () => review.tests[0] && setFocus(focus?.kind === 'test' ? focus : { kind: 'test', id: review.tests[0].id }),
              <span className="grid gap-1">
                <span>{`${review.tests.length} tests`}</span>
                <span className="flex flex-wrap gap-1.5 text-[11px] font-normal">
                  <span className="rounded-full bg-emerald-500/15 px-2 text-emerald-700 dark:text-emerald-300">{`${counts.ok} OK`}</span>
                  <span className="rounded-full bg-amber-500/15 px-2 text-amber-700 dark:text-amber-300">{`${counts.challenged} challenged`}</span>
                  <span className="rounded-full bg-muted px-2 text-muted-foreground">{`${counts.none} to judge`}</span>
                </span>
              </span>,
            )}
          </ul>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-3 w-full justify-start gap-1.5 px-2 text-muted-foreground"
            aria-expanded={showOtherFiles}
            onClick={() => setShowOtherFiles(shown => !shown)}
          >
            <ChevronRight className={cn('size-3.5 transition-transform', showOtherFiles && 'rotate-90')} />
            {`Other changed files (${others.length})`}
          </Button>
          {showOtherFiles ? (
            <ul>
              {others.map(({ path }) =>
                entry(`file:${path}`, focus?.kind === 'file' && focus.id === path, () => setFocus({ kind: 'file', id: path }), <FilePath path={path} />),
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
        <main ref={holdCurrentInView} className="flex-1 overflow-y-auto px-6 py-10 md:px-12">
          <div className="mx-auto grid max-w-6xl gap-8">
            {showsDone ? <ReviewDone review={review} celebrate={finale.celebrates} /> : null}
            {focus?.kind === 'test' ? (
              <TestList focusedTest={focus.id} challengeSignal={focusSignal} revealSignal={revealSignal} onJudge={test => judge(review, test)} onFocus={id => setFocus({ kind: 'test', id })} review={review} files={files} navigation={navigation} act={act} />
            ) : (
              <div className="grid gap-40 pb-[50vh]">
                {focus?.kind === 'point' && !focusedPoint ? <p className="text-muted-foreground">This point left the review.</p> : null}
                {focus ? null : <p className="text-muted-foreground">Press j to focus the first point.</p>}
                {rankedPoints(review).map(point => (
                  <div key={point.id} className="grid gap-8">
                    <ReviewPoint
                      point={point}
                      focused={focusedPoint?.id === point.id}
                      onFocus={focusPoint}
                      onCheck={checkPoint}
                      onCheckItem={checkPointItem}
                      focusedItem={focusedPoint?.id === point.id ? focus?.item : undefined}
                      commentSignal={focusedPoint?.id === point.id ? focusSignal : undefined}
                      revealSignal={revealSignal}
                      review={review}
                      files={files}
                      navigation={navigation}
                      openInEditor={!!workspace?.openInEditor}
                      act={stableAct}
                    />
                    {focusedPoint?.id === point.id ? peekCards : null}
                  </div>
                ))}
                <OtherFiles
                  review={review}
                  files={files}
                  navigation={navigation}
                  act={act}
                  openFile={focus?.kind === 'file' ? focus.id : undefined}
                  revealSignal={revealSignal}
                />
              </div>
            )}
            {focusedPoint ? null : peekCards}
          </div>
        </main>
      </div>
    </div>
  )
}
