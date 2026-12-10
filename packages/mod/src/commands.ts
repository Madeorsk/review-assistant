import type { EngineInterface, On } from 'claude-code'
import { reviewStartPrompt } from '@review-assistant/core'
import { openPane } from './pane.tsx'
import { reviewService } from './services.ts'

/** Registers `/code-review-start [base]` and `/code-review-open`. Command names stay literals: the engine reads them from the source. */
export async function registerCommands($: EngineInterface) {
  await $.command.register({
    name: 'code-review-start',
    description: 'Build the review of this branch: review points, tests, non-critical files',
    argumentHint: '[base]',
  })
  await $.command.register({ name: 'code-review-open', description: 'Open the review pane on the saved review of this branch, without rebuilding it' })
}

/**
 * Runs `/code-review-start`: opens the review pane and starts a turn where the agent builds or updates the branch review.
 * The prompt is submitted from a timer: the host refuses a submission from inside the command's own hook.
 * Runs `/code-review-open`: opens the pane on the saved review as it is, or answers how to build one when the branch has none.
 */
export function serveCommands(on: On) {
  on('command.run', { command: 'code-review-start' }, async ($, e) => {
    const base = e.args.trim() || undefined
    $.clock.after(0, () => void $.prompt.submit({ text: reviewStartPrompt(base) }))
    await openPane($)
    return { text: base ? `Building the review against ${base}.` : 'Building the review of this branch.' }
  })
  on('command.run', { command: 'code-review-open' }, async $ => {
    if (!(await reviewService($).read())) return { text: 'No review for this branch. Run /code-review-start to build one.' }
    await openPane($)
    return { text: 'Opened the review of this branch.' }
  })
}
