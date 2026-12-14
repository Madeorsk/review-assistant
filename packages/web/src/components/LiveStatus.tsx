import { cn } from '@/lib/utils'
import { useLiveStatus, type LiveStatus as Status } from '../api.ts'

const AGENT_NOTE = 'Live comments wake the agent only while the Claude Code mod runs.'

const LOOKS: Record<Status, { label: string; hint: string; dot: string }> = {
  connecting: { label: 'Connecting…', hint: 'Opening live updates.', dot: 'bg-amber-500 animate-pulse' },
  live: { label: 'Live', hint: `Live updates on. ${AGENT_NOTE}`, dot: 'bg-emerald-500' },
  reconnecting: { label: 'Reconnecting…', hint: 'Live updates lost: what you see may be out of date.', dot: 'bg-amber-500 animate-pulse' },
  offline: { label: 'Offline, retrying', hint: 'The review server does not answer: what you see may be out of date. Is Claude Code still running?', dot: 'bg-amber-500 animate-pulse' },
}

/** A dot and a word telling whether the review updates live, with what it means on hover. */
export const LiveStatus = () => {
  const status = useLiveStatus()
  const { label, hint, dot } = LOOKS[status]
  return (
    <span role="status" title={hint} className={cn('flex items-center gap-1.5 text-xs', status === 'live' ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-300')}>
      <span aria-hidden className={cn('size-2 rounded-full', dot)} />
      {label}
    </span>
  )
}
