import type { Thread } from '@review-assistant/core'
import { useState } from 'react'
import './ThreadView.css'

const badges = (thread: Thread) =>
  [thread.kind, thread.status, thread.applyNow && 'apply now', thread.autoApplied && 'auto-applied'].filter(Boolean) as string[]

/** A text box with a submit button. Clears after submitting; blank text is not submitted. */
const MessageForm = ({ label, submitLabel, onSubmit }: { label: string; submitLabel: string; onSubmit: (text: string) => void }) => {
  const [text, setText] = useState('')
  return (
    <form
      className="message-form"
      onSubmit={event => {
        event.preventDefault()
        if (!text.trim()) return
        onSubmit(text)
        setText('')
      }}
    >
      <textarea aria-label={label} placeholder={label} value={text} onChange={event => setText(event.target.value)} rows={3} />
      <button type="submit">{submitLabel}</button>
    </form>
  )
}

type ThreadProps = {
  thread: Thread
  onReply: (text: string) => void
  onValidate: () => void
  onApplyNow: (applyNow: boolean) => void
  onSolve: () => void
}

/** A review thread: badges, the snippet it was opened on once solved, its messages, and while not solved, its actions. */
export const ThreadView = ({ thread, onReply, onValidate, onApplyNow, onSolve }: ThreadProps) => {
  const isSolved = thread.status === 'solved'
  return (
    <article className={`thread${isSolved ? ' thread-solved' : ''}`} aria-label={`Thread on ${thread.anchor.file}:${thread.anchor.range.start}-${thread.anchor.range.end}`}>
      <header className="thread-header">
        <span className="thread-anchor">{`${thread.anchor.file}:${thread.anchor.range.start}-${thread.anchor.range.end}`}</span>
        {badges(thread).map(badge => (
          <span key={badge} className="badge">
            {badge}
          </span>
        ))}
      </header>
      {isSolved && thread.anchor.snippet ? <pre className="thread-snippet">{thread.anchor.snippet}</pre> : null}
      <ol className="thread-messages">
        {thread.messages.map(message => (
          <li key={message.id} className={`message message-${message.author}`}>
            <strong>{message.author}</strong> {message.text}
          </li>
        ))}
      </ol>
      {isSolved ? null : (
        <footer className="thread-actions">
          <MessageForm label="Reply" submitLabel="Send" onSubmit={onReply} />
          <div className="thread-buttons">
            {thread.status === 'proposed' ? (
              <button type="button" className="primary" onClick={onValidate}>
                Validate proposal
              </button>
            ) : null}
            {thread.kind === 'live' ? (
              <button type="button" onClick={() => onApplyNow(!thread.applyNow)}>
                {thread.applyNow ? 'Wait for validation' : 'Apply now'}
              </button>
            ) : null}
            <button type="button" onClick={onSolve}>
              Resolve
            </button>
          </div>
        </footer>
      )}
    </article>
  )
}

type ComposerProps = {
  rangeLabel: string
  onSubmit: (comment: { kind: Thread['kind']; applyNow: boolean; text: string }) => void
}

/** The form opening a thread on a selected range: live or batched, apply now for live comments. */
export const Composer = ({ rangeLabel, onSubmit }: ComposerProps) => {
  const [kind, setKind] = useState<Thread['kind']>('live')
  const [applyNow, setApplyNow] = useState(false)
  return (
    <section className="composer" aria-label={`Comment on ${rangeLabel}`}>
      <div className="composer-options">
        <span className="thread-anchor">{rangeLabel}</span>
        <label>
          <input type="radio" name="kind" checked={kind === 'live'} onChange={() => setKind('live')} /> Live: fixed right away
        </label>
        <label>
          <input
            type="radio"
            name="kind"
            checked={kind === 'batched'}
            onChange={() => {
              setKind('batched')
              setApplyNow(false)
            }}
          />{' '}
          Batched: fixed with the batch
        </label>
        {kind === 'live' ? (
          <label>
            <input type="checkbox" checked={applyNow} onChange={event => setApplyNow(event.target.checked)} /> Apply now
          </label>
        ) : null}
      </div>
      <MessageForm label="Comment" submitLabel="Comment" onSubmit={text => onSubmit({ kind, applyNow: kind === 'live' && applyNow, text })} />
    </section>
  )
}
