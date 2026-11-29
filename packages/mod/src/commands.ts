import type { EngineInterface, On } from 'claude-code'
import { reviewStartPrompt } from '@review-assistant/core'
import { openPane } from './pane.tsx'

/** Registers `/code-review-start [base]`. Command names stay literals: the engine reads them from the source. */
export async function registerCommands($: EngineInterface) {
  await $.command.register({
    name: 'code-review-start',
    description: 'Build the review of this branch: critical parts, tests, non-critical files',
    argumentHint: '[base]',
  })
}

/**
 * Runs `/code-review-start`: opens the review pane and starts a turn where the agent builds or updates the branch review.
 * The prompt is submitted from a timer: the host refuses a submission from inside the command's own hook.
 */
export function serveCommands(on: On) {
  on('command.run', { command: 'code-review-start' }, async ($, e) => {
    const base = e.args.trim() || undefined
    $.clock.after(0, () => void $.prompt.submit({ text: reviewStartPrompt(base) }))
    await openPane($)
    return { text: base ? `Building the review against ${base}.` : 'Building the review of this branch.' }
  })
}
