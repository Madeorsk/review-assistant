import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'
import { activityLabel, createGitReader } from '@review-assistant/core'
import { engineProcess } from './adapters.ts'
import { remember, wakeUp } from './bridge-model.ts'
import { refreshPane } from './pane.tsx'
import { reviewService } from './services.ts'
import { activity, busy, dispatched } from './state.ts'

const POLL_MS = 3000

let lastChange: number | undefined

/** The repo root, read once per module load to shorten paths in activity labels. */
let root: Promise<string> | undefined

/**
 * Starts a turn for whatever in the review needs the agent and was not dispatched yet.
 * Does nothing while a main-conversation turn runs: the end of that turn checks again.
 * A submission that fails is forgotten, so the next check retries it.
 */
export async function wakeAgent($: EngineInterface) {
  if (await read($, busy)) return
  const review = await reviewService($)
    .read()
    .catch(() => undefined)
  if (!review) return
  const found = wakeUp(review, await read($, dispatched))
  if (!found) return
  await update($, dispatched, list => remember(list, found.keys))
  $.prompt.submit({ text: found.prompt }).catch(async error => {
    await update($, dispatched, list => list.filter(key => !found.keys.includes(key)))
    $.ui.log(`review-assistant: wake-up failed: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
  })
}

/** Checks whether the review file changed since the last look: redraws the pane and wakes the agent if so. */
export async function pollReview($: EngineInterface) {
  const changed = await reviewService($)
    .changedAt()
    .catch(() => undefined)
  if (changed === lastChange) return
  lastChange = changed
  await refreshPane($)
  await wakeAgent($)
}

/** Polls the review file for the session's life. */
export function startPolling($: EngineInterface) {
  $.clock.every(POLL_MS, () => void pollReview($))
}

/** Tracks main-conversation turns: no wake-up while one runs; as one ends, the pane rereads the code it may have changed and a check runs. */
export function trackTurns(on: On) {
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) await update($, busy, () => true)
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) {
      await update($, busy, () => false)
      await setActivity($)
      await refreshPane($)
      await wakeAgent($)
    }
    return result
  })
}

/** Records `text` as what the agent is doing, for the pane and the web UI, or clears it without. A failure only reaches the debug log. */
export async function setActivity($: EngineInterface, text?: string) {
  try {
    await update($, activity, () => text ?? null)
    await reviewService($).activity.set(text)
  } catch (error) {
    $.ui.log(`review-assistant: activity not recorded: ${error instanceof Error ? error.message : String(error)}`, { to: 'debug' })
  }
}

/** Names a tool call of any loop as the agent's current activity. Starts the write and returns at once, so the call is not held up. */
export function noteActivity($: EngineInterface, call: Parameters<typeof activityLabel>[0]) {
  void (async () => {
    root ??= createGitReader(engineProcess($)).repoRoot()
    await setActivity($, activityLabel(call, await root.catch(() => '')))
  })()
}
