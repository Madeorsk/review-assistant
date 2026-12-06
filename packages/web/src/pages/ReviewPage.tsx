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
import { api, useReview } from '../api.ts'
import { DiffView } from '../components/DiffView.tsx'
import { Composer, ThreadView } from '../components/ThreadView.tsx'
import './ReviewPage.css'

const VERDICT_MARK = { none: '☐', ok: '✓', challenged: '⚑' }

const sameFocus = (a: ReviewFocus | null, b: ReviewFocus) => a?.kind === b.kind && a.id === b.id && a.chunk === b.chunk

/** Text of a file at HEAD, fetched when `path` is set; `undefined` while loading or when missing. */
const useFileAtHead = (path: string | undefined) => {
  const [text, setText] = useState<string>()
  useEffect(() => {
    setText(undefined)
    if (!path) return
    let isCurrent = true
    api
      .file(path)
      .then(result => isCurrent && setText(result))
      .catch(() => undefined)
    return () => {
      isCurrent = false
    }
  }, [path])
  return text
}

const Detail = ({ review, files, focus, act }: { review: Review; files: DiffFile[]; focus: ReviewFocus; act: (action: () => Promise<unknown>) => void }) => {
  const [selection, setSelection] = useState<LineSelection>()
  useEffect(() => setSelection(undefined), [focus.kind, focus.id, focus.chunk])
  const target = focusTarget(review, focus)
  const needsFile = !!target?.range && !linesFor(files, target).length
  const fileText = useFileAtHead(needsFile ? target?.file : undefined)
  if (!target) return <p className="muted">This entry left the review.</p>

  const lines = linesFor(files, target, fileText)
  const range = selection && selectedRange(selection)

  return (
    <section className="detail">
      <header className="detail-header">
        <h2>{target.title}</h2>
        {focus.kind === 'point' ? (
          <label className="reviewed">
            <input type="checkbox" checked={!!target.reviewed} onChange={event => act(() => api.setReviewed(focus.id, event.target.checked))} /> Reviewed
          </label>
        ) : null}
        {focus.kind === 'test' ? (
          <label className="reviewed">
            <input type="checkbox" checked={target.verdict === 'ok'} onChange={event => act(() => api.setVerdict(focus.id, event.target.checked ? 'ok' : 'none'))} /> OK
          </label>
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
        <p className="muted">No code to show for this entry.</p>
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

  const act = (action: () => Promise<unknown>) => {
    setError(undefined)
    action()
      .then(reload)
      .catch(failure => setError(failure instanceof Error ? failure.message : String(failure)))
  }

  if (state.status === 'loading') return <p className="muted page">Loading the review…</p>
  if (state.status === 'missing') return <p className="page">{state.message}</p>
  if (state.status === 'error') return <p className="page error">{`Review unavailable: ${state.message}`}</p>

  const { review, files } = state
  const stats = progress(review)
  const entry = (key: ReviewFocus, label: ReactNode) => (
    <li key={`${key.kind}:${key.id}:${key.chunk ?? ''}`}>
      <button type="button" className={`entry${sameFocus(focus, key) ? ' entry-active' : ''}`} onClick={() => setFocus(key)}>
        {label}
      </button>
    </li>
  )

  return (
    <div className="review-page">
      <header className="topbar">
        <strong>{review.branch}</strong>
        <span>{`points ${stats.points.done}/${stats.points.total} · tests ${stats.tests.done}/${stats.tests.total}`}</span>
        <button type="button" className="primary" disabled={stats.batchable === 0} onClick={() => act(api.submitBatch)}>
          {`Submit batch (${stats.batchable})`}
        </button>
        <span className="muted note">Live comments wake the agent only while the Claude Code mod runs.</span>
      </header>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
      <div className="columns">
        <nav className="sidebar" aria-label="Review entries">
          <h3>Review points</h3>
          <ul>
            {rankedPoints(review).map(point => (
              <li key={`point:${point.id}`}>
                <span>{`${point.reviewed ? '☑' : '☐'} #${point.rank} ${point.title}`}</span>
                <ul>
                  {point.chunks.map((chunk, index) =>
                    entry(
                      { kind: 'point', id: point.id, chunk: index },
                      <>
                        <span>{`${chunk.file}:${chunk.range.start}-${chunk.range.end}`}</span>
                        <span className="muted">{chunk.note}</span>
                      </>,
                    ),
                  )}
                </ul>
              </li>
            ))}
          </ul>
          <h3>Tests</h3>
          <ul>
            {review.tests.map(test =>
              entry(
                { kind: 'test', id: test.id },
                <>
                  <span>{`${VERDICT_MARK[test.verdict]} ${test.title}`}</span>
                  {test.summary ? <span className="muted">{test.summary}</span> : null}
                </>,
              ),
            )}
          </ul>
          <button type="button" className="disclosure" aria-expanded={showNonCritical} onClick={() => setShowNonCritical(shown => !shown)}>
            {`${showNonCritical ? '▾' : '▸'} Non-critical files (${review.nonCriticalFiles.length})`}
          </button>
          {showNonCritical ? <ul>{review.nonCriticalFiles.map(file => entry({ kind: 'file', id: file }, <span>{file}</span>))}</ul> : null}
        </nav>
        <main className="main">
          {focus ? <Detail review={review} files={files} focus={focus} act={act} /> : <p className="muted">Pick a review point, a test or a file.</p>}
        </main>
      </div>
    </div>
  )
}
