import { agentTask, type Thread } from '@review-assistant/core'
import { CircleCheck } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useActivity } from '../api.ts'
import { BrandLoader } from './Brand.tsx'
import { Markdown } from './Markdown.tsx'

/** Frames to wait for a composer drawn inside code to reach the page before giving up on focusing it. */
const MAX_FOCUS_FRAMES = 60

const badges = (thread: Thread) =>
  [thread.kind, thread.status === 'draft' ? 'draft, sent with the batch' : thread.status, thread.applyNow && 'apply now', thread.autoApplied && 'auto-applied'].filter(
    Boolean,
  ) as string[]

/** A text box with a submit button, also submitted by Ctrl+Enter or Cmd+Enter. Clears after submitting; blank text is not submitted. */
const MessageForm = ({ label, submitLabel, onSubmit, autoFocus }: { label: string; submitLabel: string; onSubmit: (text: string) => void; autoFocus?: boolean }) => {
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!autoFocus) return
    let frame = 0
    let tries = 0
    const focusOnceShown = () => {
      if (box.current?.isConnected) return box.current.focus()
      if (++tries < MAX_FOCUS_FRAMES) frame = requestAnimationFrame(focusOnceShown)
    }
    frame = requestAnimationFrame(focusOnceShown)
    return () => cancelAnimationFrame(frame)
  }, [autoFocus])
  return (
    <form
      className="grid gap-2"
      onSubmit={event => {
        event.preventDefault()
        if (!text.trim()) return
        onSubmit(text)
        setText('')
      }}
    >
      <Textarea
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
          event.preventDefault()
          event.currentTarget.form?.requestSubmit()
        }}
        rows={3}
        ref={box}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">
          <kbd className="rounded border px-1 font-mono">Ctrl</kbd> + <kbd className="rounded border px-1 font-mono">Enter</kbd>
        </span>
        <Button type="submit" size="sm">
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

type ThreadProps = {
  thread: Thread
  /** Label of what the thread is anchored on, e.g. `src/a.ts:2-3`. */
  anchor: string
  onReply: (text: string) => void
  onValidate: () => void
  onApplyNow: (applyNow: boolean) => void
  onSolve: () => void
}

/**
 * A review thread: badges, its messages as Markdown, and its actions. While the agent has to answer or fix it, an animated line says so.
 * Solved, it shows folded into one line with its first message, unless the agent solved it while shown; resolving it folds it.
 * Expanded, a solved thread shows the snippet it was opened on, and a reply reopens it.
 */
export const ThreadView = ({ thread, anchor, onReply, onValidate, onApplyNow, onSolve }: ThreadProps) => {
  const isSolved = thread.status === 'solved'
  const task = agentTask(thread)
  const activity = useActivity()
  const [expanded, setExpanded] = useState(!isSolved)
  if (isSolved && !expanded) {
    return (
      <button
        type="button"
        aria-label={`Resolved thread on ${anchor}`}
        aria-expanded={false}
        className="my-1 flex w-full items-center gap-2 rounded-md border border-dashed px-2.5 py-1 text-left text-xs text-muted-foreground hover:bg-muted/60"
        onClick={() => setExpanded(true)}
      >
        <CircleCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <span className="shrink-0">Resolved</span>
        <span className="truncate">{thread.messages[0]?.text}</span>
        <span className="ml-auto shrink-0 tabular-nums">{`${thread.messages.length} msg`}</span>
      </button>
    )
  }
  return (
    <article className={cn('my-2 grid gap-2 rounded-lg border bg-card p-3 text-sm', isSolved && 'opacity-75')} aria-label={`Thread on ${anchor}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground">{anchor}</span>
        {badges(thread).map(badge => (
          <Badge key={badge} variant="outline">
            {badge}
          </Badge>
        ))}
        {isSolved ? (
          <Button type="button" size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" aria-expanded onClick={() => setExpanded(false)}>
            Fold
          </Button>
        ) : null}
      </header>
      {isSolved && 'snippet' in thread.anchor && thread.anchor.snippet ? (
        <pre className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap">{thread.anchor.snippet}</pre>
      ) : null}
      <ol className="grid gap-3">
        {thread.messages.map(message => (
          <li key={message.id} className="grid gap-1">
            <strong className={cn('text-xs', message.author === 'agent' ? 'text-primary' : 'text-muted-foreground')}>{message.author}</strong>
            <Markdown source={message.text} className="gap-2 text-sm" codeFile={'file' in thread.anchor ? thread.anchor.file : undefined} />
          </li>
        ))}
        {task ? (
          <li role="status" className="flex items-center gap-2 text-muted-foreground">
            <BrandLoader className="size-5 shrink-0 text-primary" />
            <span className="grid min-w-0">
              {task === 'fixing' ? 'Claude is applying the fix…' : 'Claude is answering…'}
              {activity ? <span className="truncate text-xs">{activity.text}</span> : null}
            </span>
          </li>
        ) : null}
      </ol>
      {isSolved ? (
        <footer>
          <MessageForm label="Reply to reopen" submitLabel="Reopen" onSubmit={onReply} />
        </footer>
      ) : (
        <footer className="grid gap-2">
          <MessageForm label="Reply" submitLabel="Send" onSubmit={onReply} />
          <div className="flex flex-wrap gap-2">
            {thread.status === 'proposed' ? (
              <Button type="button" size="sm" onClick={onValidate}>
                Validate proposal
              </Button>
            ) : null}
            {thread.kind === 'live' ? (
              <Button type="button" size="sm" variant="outline" onClick={() => onApplyNow(!thread.applyNow)}>
                {thread.applyNow ? 'Wait for validation' : 'Apply now'}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setExpanded(false)
                onSolve()
              }}
            >
              {thread.status === 'draft' ? 'Discard' : 'Resolve'}
            </Button>
          </div>
        </footer>
      )}
    </article>
  )
}

type ComposerProps = {
  rangeLabel: string
  /** Puts the cursor in the comment box when the composer appears. */
  autoFocus?: boolean
  onSubmit: (comment: { kind: Thread['kind']; applyNow: boolean; text: string }) => void
}

/** The form opening a thread on a selected range: live or batched, apply now for live comments. */
export const Composer = ({ rangeLabel, onSubmit, autoFocus }: ComposerProps) => {
  const [kind, setKind] = useState<Thread['kind']>('live')
  const [applyNow, setApplyNow] = useState(false)
  const applyNowId = useId()
  return (
    <section className="my-2 grid gap-2 rounded-lg border bg-card p-3 text-sm" aria-label={`Comment on ${rangeLabel}`}>
      <span className="font-mono text-xs text-muted-foreground">{rangeLabel}</span>
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <label className="flex items-center gap-1.5">
            <input type="radio" name="kind" className="accent-primary" checked={kind === 'live'} onChange={() => setKind('live')} /> Live: fixed right away
          </label>
          {kind === 'live' ? (
            <div className="flex items-center gap-1.5 border-l pl-4">
              <Checkbox id={applyNowId} checked={applyNow} onCheckedChange={checked => setApplyNow(checked === true)} />
              <Label htmlFor={applyNowId}>Apply now</Label>
            </div>
          ) : null}
        </div>
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            name="kind"
            className="accent-primary"
            checked={kind === 'batched'}
            onChange={() => {
              setKind('batched')
              setApplyNow(false)
            }}
          />{' '}
          Batched: sent with the batch
        </label>
      </div>
      <MessageForm label="Comment" submitLabel="Comment" autoFocus={autoFocus} onSubmit={text => onSubmit({ kind, applyNow: kind === 'live' && applyNow, text })} />
    </section>
  )
}
