import type { Batch, Thread } from './review.ts'

const count = (items: number, one: string, many: string) => `${items} ${items === 1 ? one : many}`

/** The one line starting a review: the agent calls start_review, which returns `reviewInstructions`. */
export const reviewStartPrompt = (base?: string) =>
  `Build the review of this branch${base ? ` against ${base}` : ''}: call start_review${base ? ` with base "${base}"` : ''} and follow the instructions it returns.`

/** How to build the review of the checked-out branch, returned by start_review. */
export const reviewInstructions = [
  'Build the code review of the checked-out branch with the review-assistant tools. Do not change any code.',
  'The reviewer must come out understanding everything about this code, not just approving it: teach, do not summarize.',
  '',
  '1. Read the diff of the branch: `git diff <base>..HEAD`, base and head as start_review returned them.',
  '2. Split the change into review points, one concern each, so a reader understands the change point after point.',
  '   Rank them in that reading order: what the rest builds on first.',
  '   Each point: a short title, an explanation that teaches what changes, why, and how it works, then its chunks.',
  '   Chunks: as small as possible, never a whole file, ordered by the flow of the code (caller before callee, data before use).',
  '   Each chunk: a title of a few words saying what it does (the reader scans titles first), file, head-side line range,',
  '   and a note explaining its role in the point and anything non-obvious in it.',
  '   A chunk may show unchanged code when the point needs it as context.',
  '   When a point has a flow worth seeing (calls across files, data moving, state changes), add a diagram and walkthrough steps:',
  '   - diagram: SVG with a viewBox, no script or event attributes, colors from currentColor; an id on each node and edge.',
  '   - steps: in the order the code runs, each a short sentence, its chunk index (0-based), the lines it lights inside that chunk, and the node and edge ids it highlights.',
  '   Leave both out for a simple point.',
  '   Call set_review_points with all of them.',
  '3. List the tests: tests changed by the branch, plus existing tests covering changed code.',
  '   Title as written in the test. Summary: 10 words max, only when it adds to the title.',
  '   Call set_tests with all of them.',
  '4. Call set_non_critical_files with the changed files covered by no review point.',
  '   Every changed hunk must land in a review point or a non-critical file. Check the diff hunk by hunk before ending.',
  '5. If the review already had points or tests, keep what is still accurate: identical points keep their check, identical tests their verdict.',
  '6. End with one line: counts of review points, tests and non-critical files.',
].join('\n')

/** How to answer and fix review threads and submitted batches, returned by list_agent_queue. */
export const queueInstructions = [
  'Handle each thread of the queue:',
  '- Read the thread and the code it anchors. Answer or ask with reply_thread, or propose a fix with propose_fix.',
  '- A thread on a challenged test questions the test itself: read it with read_review, then answer or propose a better test.',
  '- Never change code for a batched thread: it is fixed when the user submits its batch.',
  '- A live thread that is validated, or flagged apply now: apply the fix, commit it alone, then update_review_points and update_tests for what moved, then solve_thread naming the commit.',
  '- A trivial live fix (typo, rename, one obvious line): you may apply and commit it without validation, then auto_apply_thread.',
  '- A validated thread with a new user message: if the message changes the fix, reopen_thread or propose_fix again. Otherwise go on with the validated fix.',
  '- A question answered with nothing left to do: solve_thread.',
  '- Never touch solved threads.',
  '',
  'For each pending batch: apply the validated proposal of each of its threads, commit all its fixes together in one commit,',
  'call update_review_points and update_tests for what moved, then solve_thread on each thread, naming the commit.',
].join('\n')

/** The one line waking the agent for threads: what waits, and to call list_agent_queue, which returns `queueInstructions`. */
export const wakeUpPrompt = (queue: { awaiting: Thread[]; readyToFix: Thread[] }) => {
  const waiting = [
    queue.awaiting.length && `${count(queue.awaiting.length, 'thread', 'threads')} to answer`,
    queue.readyToFix.length && `${count(queue.readyToFix.length, 'fix', 'fixes')} to apply`,
  ].filter(Boolean)
  return `Review: ${waiting.join(', ')}. Call list_agent_queue and follow its instructions.`
}

/** The one line waking the agent for a submitted batch, to call list_agent_queue, which returns `queueInstructions`. */
export const batchFixPrompt = (batch: Batch & { threads: Thread[] }) =>
  `Review batch ${batch.id} submitted, ${count(batch.threads.length, 'thread', 'threads')} to fix in one commit. Call list_agent_queue and follow its instructions.`
