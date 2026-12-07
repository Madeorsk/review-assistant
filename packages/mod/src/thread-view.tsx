import type { Thread } from '@review-assistant/core'
import type { Ui } from './ui.ts'

/** One line of chips for a thread: kind, status and flags. */
export const threadBadges = (thread: Thread) =>
  [thread.kind, thread.status === 'draft' ? 'draft, sent with the batch' : thread.status, thread.applyNow && 'apply now', thread.autoApplied && 'auto-applied']
    .filter(Boolean)
    .join(' · ')

/** Draws the form opening a thread on `rangeLabel`. Element keys start with `composer:`; its text field is `composer:text`. */
export const composerView = (
  ui: Ui,
  props: {
    rangeLabel: string
    kind: Thread['kind']
    applyNow: boolean
    onKind: (kind: Thread['kind']) => void
    onApplyNow: (applyNow: boolean) => void
    onSubmit: (text: string) => void
    onCancel: () => void
  },
) => {
  const { Box, Text, Button, Input } = ui
  return (
    <Box key="composer:box" flexDirection="column" borderStyle="round" paddingX={1}>
      <Text dimColor>{`Comment on ${props.rangeLabel}`}</Text>
      <Input key="composer:text" placeholder="Comment" submitLabel="Comment" rows={3} onSubmit={text => text.trim() && props.onSubmit(text)} />
      <Box flexDirection="row" gap={2}>
        <Button key="composer:kind" onPress={() => props.onKind(props.kind === 'live' ? 'batched' : 'live')}>
          {props.kind === 'live' ? 'Live: fixed right away' : 'Batched: sent with the batch'}
        </Button>
        {props.kind === 'live' ? (
          <Button key="composer:apply-now" onPress={() => props.onApplyNow(!props.applyNow)}>
            {props.applyNow ? '[x] Apply now' : '[ ] Apply now'}
          </Button>
        ) : null}
        <Button key="composer:cancel" dimColor onPress={props.onCancel}>
          Cancel
        </Button>
      </Box>
    </Box>
  )
}
