import type { Thread } from '@review-assistant/core'
import type { Ui } from './ui.ts'

/** One line of chips for a thread: kind, status and flags. */
export const threadBadges = (thread: Thread) =>
  [thread.kind, thread.status === 'draft' ? 'draft, sent with the batch' : thread.status, thread.applyNow && 'apply now', thread.autoApplied && 'auto-applied']
    .filter(Boolean)
    .join(' · ')

/**
 * Draws a thread: badges, the snippet it was opened on, its messages, and while not solved, its actions.
 * A solved thread is read-only. Element keys start with `thread:<id>:`.
 */
export const threadView = (
  ui: Ui,
  props: {
    thread: Thread
    /** Label of what the thread is anchored on, e.g. `src/a.ts:2-3`. */
    anchor: string
    onReply: (text: string) => void
    onValidate: () => void
    onApplyNow: (applyNow: boolean) => void
    onSolve: () => void
  },
) => {
  const { Box, Text, Button, Input } = ui
  const { thread } = props
  const key = (name: string) => `thread:${thread.id}:${name}`
  const isSolved = thread.status === 'solved'
  return (
    <Box key={key('box')} flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
      <Text dimColor>
        {`${props.anchor} · ${threadBadges(thread)}`}
      </Text>
      {isSolved && 'snippet' in thread.anchor && thread.anchor.snippet ? (
        <Text dimColor italic>
          {thread.anchor.snippet}
        </Text>
      ) : null}
      {thread.messages.map(message => (
        <Text>
          <Text weight="bold" color={message.author === 'agent' ? 'claude' : 'text'}>{`${message.author}: `}</Text>
          {message.text}
        </Text>
      ))}
      {isSolved ? null : (
        <Box key={key('actions')} flexDirection="column">
          <Input key={key('reply')} placeholder="Reply" submitLabel="Send" rows={2} onSubmit={text => text.trim() && props.onReply(text)} />
          <Box flexDirection="row" gap={2}>
            {thread.status === 'proposed' ? (
              <Button key={key('validate')} variant="primary" onPress={props.onValidate}>
                Validate proposal
              </Button>
            ) : null}
            {thread.kind === 'live' ? (
              <Button key={key('apply-now')} onPress={() => props.onApplyNow(!thread.applyNow)}>
                {thread.applyNow ? 'Wait for validation' : 'Apply now'}
              </Button>
            ) : null}
            <Button key={key('solve')} dimColor onPress={props.onSolve}>
              {thread.status === 'draft' ? 'Discard' : 'Resolve'}
            </Button>
          </Box>
        </Box>
      )}
    </Box>
  )
}

/** Draws the form opening a thread on the selected range. Element keys start with `composer:`. */
export const composerView = (
  ui: Ui,
  props: {
    rangeLabel: string
    kind: Thread['kind']
    applyNow: boolean
    onKind: (kind: Thread['kind']) => void
    onApplyNow: (applyNow: boolean) => void
    onSubmit: (text: string) => void
  },
) => {
  const { Box, Text, Button, Input } = ui
  return (
    <Box key="composer:box" flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{`Comment on ${props.rangeLabel}`}</Text>
      <Box flexDirection="row" gap={2}>
        <Button key="composer:kind" onPress={() => props.onKind(props.kind === 'live' ? 'batched' : 'live')}>
          {props.kind === 'live' ? 'Live: fixed right away' : 'Batched: sent with the batch'}
        </Button>
        {props.kind === 'live' ? (
          <Button key="composer:apply-now" onPress={() => props.onApplyNow(!props.applyNow)}>
            {props.applyNow ? '☑ Apply now' : '☐ Apply now'}
          </Button>
        ) : null}
      </Box>
      <Input key="composer:text" placeholder="Comment" submitLabel="Comment" rows={3} onSubmit={text => text.trim() && props.onSubmit(text)} />
    </Box>
  )
}
