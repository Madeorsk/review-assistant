import type { Thread } from './review.ts'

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
  'Write plain, simple words and short sentences. Never a wall of text: the reader gets lost.',
  '',
  '2. Split the change into review points, one concern each, so a reader understands the change point after point.',
  '   Rank them in that reading order: what the rest builds on first.',
  '   Each point: a short title, an explanation of what changes and why (40 words max), then its items.',
  '3. Items are what the reader checks one by one. Pick the kinds that make the point understood:',
  '   - code: file, head-side line range, note. As small as possible, never a whole file. May show unchanged code as context.',
  '   - diagram: SVG with a viewBox, no script or event attributes, colors from currentColor.',
  '   - image: repo-relative path of an image file of the repo, e.g. a screenshot.',
  '   - text: Markdown for a concept, a before and after, a short list or table (80 words max).',
  '   - walkthrough: steps in the order the code runs. Each step: a short sentence, a code item index of the point (0-based),',
  '     the lines it lights inside that code item, and node and edge ids of its own SVG (an id on each node and edge).',
  '   Every item: a title of a few words (the reader scans titles first). Notes: one or two short sentences (25 words max).',
  '   Order items by the flow: caller before callee, data before use.',
  '   Place a walkthrough where its flow helps read the items after it. Never last, as a recap of what the reader already checked.',
  '   Call set_review_points with all of them.',
  '4. List the tests: tests changed by the branch, plus existing tests covering changed code.',
  '   Title as written in the test. Summary: 10 words max, only when it adds to the title.',
  '   Call set_tests with all of them.',
  '5. Call set_non_critical_files with the changed files covered by no review point.',
  '   Every changed hunk must land in a code item or a non-critical file. Check the diff hunk by hunk before ending.',
  '6. If the review already had points or tests, keep what is still accurate: identical items keep their check, identical tests their verdict.',
  '7. End with one line: counts of review points, tests and non-critical files.',
].join('\n')

/** How to answer and fix review threads, returned by list_agent_queue. */
export const queueInstructions = [
  'Handle each thread of the queue. Batched comments reach you all at once when the user submits their batch.',
  '- Read the thread and the code it anchors. Answer or ask with reply_thread, or propose a fix with propose_fix.',
  '- A thread on a challenged test questions the test itself: read it with read_review, then answer or propose a better test.',
  '- A thread anchored on a point item (pointId, item) questions that text, diagram, image or walkthrough (its title may name a step): read it with read_review, then answer, or fix the item with update_review_points.',
  '- A thread that is validated, or flagged apply now: apply the fix, commit it alone, then solve_thread naming the commit.',
  '  Line ranges follow each commit on their own; items and tests whose lines changed lose their check.',
  '  After the commit, read_review with the changed files. Only if the fix made an item or test wrong (note, title, a range to grow or shrink),',
  '  patch it with update_review_points (itemChanges) or update_tests.',
  '- A trivial fix (typo, rename, one obvious line): you may apply and commit it without validation, then auto_apply_thread.',
  '- A validated thread with a new user message: if the message changes the fix, reopen_thread or propose_fix again. Otherwise go on with the validated fix.',
  '- A question answered with nothing left to do: solve_thread.',
  '- Never touch solved threads.',
].join('\n')

/** The one line waking the agent for threads: what waits, and to call list_agent_queue, which returns `queueInstructions`. */
export const wakeUpPrompt = (queue: { awaiting: Thread[]; readyToFix: Thread[] }) => {
  const waiting = [
    queue.awaiting.length && `${count(queue.awaiting.length, 'thread', 'threads')} to answer`,
    queue.readyToFix.length && `${count(queue.readyToFix.length, 'fix', 'fixes')} to apply`,
  ].filter(Boolean)
  return `Review: ${waiting.join(', ')}. Call list_agent_queue and follow its instructions.`
}
