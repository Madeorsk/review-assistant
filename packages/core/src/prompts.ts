import type { Anchor, Batch, Thread } from './review.ts'

const describeAnchor = (anchor: Anchor) =>
  'testId' in anchor ? `challenged test ${anchor.testId}` : `${anchor.file}:${anchor.range.start}-${anchor.range.end}`

const describeThread = (thread: Thread) => {
  const last = thread.messages.at(-1)
  const flags = [thread.kind, thread.status, thread.applyNow && 'apply now'].filter(Boolean).join(', ')
  return `- ${thread.id} (${flags}) on ${describeAnchor(thread.anchor)}${last ? `, last ${last.author}: "${last.text}"` : ''}`
}

/** Instructions for the agent to build the review of the checked-out branch. */
export const reviewStartPrompt = (base?: string) =>
  [
    'Build the code review of the checked-out branch with the review-assistant tools. Do not change any code.',
    'The reviewer must come out understanding everything about this code, not just approving it: teach, do not summarize.',
    '',
    `1. Call start_review${base ? ` with base "${base}"` : ''}. It returns the review and the changed files.`,
    '2. Read the diff of the branch: `git diff <base>..HEAD`, base and head as start_review returned them.',
    '3. Split the change into review points, one concern each, so a reader understands the change point after point.',
    '   Rank them in that reading order: what the rest builds on first.',
    '   Each point: a short title, an explanation that teaches what changes, why, and how it works, then its chunks.',
    '   Chunks: as small as possible, never a whole file, ordered by the flow of the code (caller before callee, data before use).',
    '   Each chunk: file, head-side line range, and a note explaining its role in the point and anything non-obvious in it.',
    '   A chunk may show unchanged code when the point needs it as context.',
    '   When a point has a flow worth seeing (calls across files, data moving, state changes), add a diagram and walkthrough steps:',
    '   - diagram: SVG with a viewBox, no script or event attributes, colors from currentColor; an id on each node and edge.',
    '   - steps: in the order the code runs, each a short sentence, its chunk index (0-based), the lines it lights inside that chunk, and the node and edge ids it highlights.',
    '   Leave both out for a simple point.',
    '   Call set_review_points with all of them.',
    '4. List the tests: tests changed by the branch, plus existing tests covering changed code.',
    '   Title as written in the test. Summary: 10 words max, only when it adds to the title.',
    '   Call set_tests with all of them.',
    '5. Call set_non_critical_files with the changed files covered by no review point.',
    '   Every changed hunk must land in a review point or a non-critical file. Check the diff hunk by hunk before ending.',
    '6. If the review already had points or tests, keep what is still accurate: identical points keep their check, identical tests their verdict.',
    '7. End with one line: counts of review points, tests and non-critical files.',
  ].join('\n')

/** Rules for answering and fixing review threads, followed by the threads that need the agent now. */
export const wakeUpPrompt = (queue: { awaiting: Thread[]; readyToFix: Thread[] }) =>
  [
    'Review threads need you. Call list_agent_queue for full details, then handle each thread:',
    '',
    '- Read the thread and the code it anchors. Answer or ask with reply_thread, or propose a fix with propose_fix.',
    '- A thread on a challenged test questions the test itself: read it with read_review, then answer or propose a better test.',
    '- Never change code for a batched thread: it is fixed when the user submits its batch.',
    '- A live thread that is validated, or flagged apply now: apply the fix, commit it alone, then update_review_points and update_tests for what moved, then solve_thread naming the commit.',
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
    '3. Call update_review_points and update_tests for what moved.',
    '4. Call solve_thread on each thread, naming the commit.',
  ].join('\n')
