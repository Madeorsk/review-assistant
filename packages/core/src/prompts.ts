import type { Batch, Thread } from './review.ts'

const describeThread = (thread: Thread) => {
  const last = thread.messages.at(-1)
  const flags = [thread.kind, thread.status, thread.applyNow && 'apply now'].filter(Boolean).join(', ')
  return `- ${thread.id} (${flags}) on ${thread.anchor.file}:${thread.anchor.range.start}-${thread.anchor.range.end}${last ? `, last ${last.author}: "${last.text}"` : ''}`
}

/** Instructions for the agent to build the review of the checked-out branch. */
export const reviewStartPrompt = (base?: string) =>
  [
    'Build the code review of the checked-out branch with the review-assistant tools. Do not change any code.',
    '',
    `1. Call start_review${base ? ` with base "${base}"` : ''}. It returns the review and the changed files.`,
    '2. Read the diff of the branch: `git diff <base>..HEAD`, base and head as start_review returned them.',
    '3. Find every critical part: a hunk or symbol whose bug would hurt (security, data, money, core logic, public API).',
    '   Rank them, most critical first, with a one-line reason each. Ranges are head-side line numbers.',
    '   Call set_critical_parts with all of them.',
    '4. List the tests: tests changed by the branch, plus existing tests covering changed code.',
    '   Title as written in the test. Summary of what it pins: 10 words max, only when the title is not enough.',
    '   Call set_tests with all of them.',
    '5. Call set_non_critical_files with the changed files holding no critical part.',
    '6. If the review already had parts or tests, keep what is still accurate: identical entries keep their reviewed check.',
    '7. End with one line: counts of critical parts, tests and non-critical files.',
  ].join('\n')

/** Rules for answering and fixing review threads, followed by the threads that need the agent now. */
export const wakeUpPrompt = (queue: { awaiting: Thread[]; readyToFix: Thread[] }) =>
  [
    'Review threads need you. Call list_agent_queue for full details, then handle each thread:',
    '',
    '- Read the thread and the code it anchors. Answer or ask with reply_thread, or propose a fix with propose_fix.',
    '- Never change code for a batched thread: it is fixed when the user submits its batch.',
    '- A live thread that is validated, or flagged apply now: apply the fix, commit it alone, then update_critical_parts and update_tests for what moved, then solve_thread naming the commit.',
    '- A trivial live fix (typo, rename, one obvious line): you may apply and commit it without validation, then auto_apply_thread.',
    '- A validated thread with a new user message: if the message changes the fix, reopen_thread or propose_fix again. Otherwise go on with the validated fix.',
    '- A question answered with nothing left to do: solve_thread.',
    '- Never touch solved threads.',
    '',
    ...(queue.awaiting.length ? ['Awaiting an answer:', ...queue.awaiting.map(describeThread)] : []),
    ...(queue.readyToFix.length ? ['Ready to fix:', ...queue.readyToFix.map(describeThread)] : []),
  ].join('\n')

/** Instructions to fix every thread of a submitted batch in one commit. */
export const batchFixPrompt = (batch: Batch & { threads: Thread[] }) =>
  [
    `The user submitted review batch ${batch.id}. Fix its threads now:`,
    '',
    ...batch.threads.map(describeThread),
    '',
    '1. Read each thread with list_agent_queue and apply its validated proposal.',
    '2. Commit all the fixes of the batch together, in one commit.',
    '3. Call update_critical_parts and update_tests for what moved.',
    '4. Call solve_thread on each thread, naming the commit.',
  ].join('\n')
