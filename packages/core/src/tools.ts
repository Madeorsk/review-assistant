import { z } from 'zod'
import { checkPlainText, checkSteps, ItemSchema, LineRangeSchema, ReviewPointFieldsSchema, StepSchema, TestEntrySchema } from './review.ts'
import { queueInstructions, reviewInstructions } from './prompts.ts'
import { reviewSlice } from './review-view.ts'
import type { ReviewService } from './service.ts'
import { DEFAULT_HISTORY_SIZE, SETTINGS_SCOPES } from './settings.ts'

export type ToolResult = { text: string; isError?: boolean }

/** One agent tool, independent of the host that registers it. */
export type AgentTool = {
  name: string
  description: string
  /** JSON Schema of the input object. */
  inputSchema: Record<string, unknown>
  /** Validates `input`, runs the tool, and resolves a result. Never rejects: failures come back with `isError`. */
  handler: (input: unknown) => Promise<ToolResult>
}

const tool = <Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: Shape,
  run: (input: z.infer<z.ZodObject<Shape>>) => Promise<unknown>,
): AgentTool => {
  const schema = z.object(shape)
  const { $schema: _, ...inputSchema } = z.toJSONSchema(schema) as Record<string, unknown>
  return {
    name,
    description,
    inputSchema,
    handler: async input => {
      const parsed = schema.safeParse(input ?? {})
      if (!parsed.success) return { text: `Invalid input: ${z.prettifyError(parsed.error)}`, isError: true }
      try {
        const result = await run(parsed.data)
        return { text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error), isError: true }
      }
    },
  }
}

/** The reply of a write: the saved revision, never the review itself, which can weigh tens of kilobytes. */
const saved = async (write: Promise<{ revision: number }>) => `Saved, revision ${(await write).revision}.`

/** The reply of a replacement: the saved revision, then what it removed, when anything, and how to undo it. */
const undoable = (revision: number, removed?: string) =>
  removed ? `Saved, revision ${revision}. ${removed}. To undo, restore_review revision ${revision - 1}.` : `Saved, revision ${revision}.`

const threadId = z.string().describe('Id of the thread')
const text = z.string().min(1)

/** Every agent tool, bound to a review service. Hosts register them as-is. */
export const createAgentTools = (service: ReviewService) => [
  tool(
    'start_review',
    'Create the review of the checked-out branch, or move an existing one to the current base and head. Returns how to build the review, then the review and the changed files.',
    { base: z.string().optional().describe('Ref to diff against instead of the default base') },
    async ({ base }) => `${reviewInstructions}\n\n${JSON.stringify(await service.start(base), null, 2)}`,
  ),
  tool(
    'read_review',
    'Read the review of the checked-out branch: review points, tests, non-critical files, threads, batches. ' +
      'With files or pointIds, only the points showing those files or named, the tests in those files, and their threads.',
    {
      files: z.array(z.string().min(1)).optional().describe('Repo-relative paths'),
      pointIds: z.array(z.string().min(1)).optional(),
    },
    async filter => {
      const review = await service.read()
      return review ? reviewSlice(review, filter) : 'No review for this branch. Run start_review first.'
    },
  ),
  tool(
    'set_review_points',
    'Replace every ranked review point with the given ones. Points left out are deleted, with their checks; an empty list deletes them all. ' +
      'To change some points, use update_review_points: it leaves the others alone. ' +
      'A point keeps its id and checks when given with its current title. The reply names the deleted points; restore_review undoes the call. Each point is one concern: a title, a short explanation, then ordered items of any kind: ' +
      'code (file, head-side range, note), diagram (SVG), image (repo path), text (Markdown), walkthrough (steps over the code items). Plain, short words only.',
    {
      points: z.array(
        ReviewPointFieldsSchema.omit({ id: true, reviewed: true, reviewedItems: true }).superRefine((point, context) => {
          checkSteps(point, context)
          checkPlainText(point, context)
        }),
      ),
    },
    async ({ points }) => {
      const before = (await service.read())?.points ?? []
      const review = await service.setReviewPoints(points)
      const deleted = before.filter(old => !review.points.some(point => point.id === old.id)).map(point => point.title)
      return undoable(review.revision, deleted.length ? `Deleted ${deleted.length} points: ${deleted.join(', ')}` : undefined)
    },
  ),
  tool(
    'list_review_history',
    'List earlier versions of the review, newest first: revision, point titles, test and thread counts. Use it to find the version to restore after a bad change.',
    {},
    () => service.history(),
  ),
  tool(
    'restore_review',
    'Put back the review as it was at a revision from list_review_history. Replaces everything saved since, the user\'s checks and threads included. The restore can itself be undone.',
    { revision: z.int().min(1) },
    async ({ revision }) => `Restored revision ${revision}. ${await saved(service.restore(revision))}`,
  ),
  tool(
    'read_review_settings',
    'Read the review settings: the history size in effect, then each scope with its file and settings. Scopes, narrowest first, which wins: ' +
      'review (this branch only), repo (every review of the repo), user (every repo of the user). Default history size: ' + DEFAULT_HISTORY_SIZE + '.',
    {},
    () => service.settings.read(),
  ),
  tool(
    'set_review_settings',
    'Change review settings at one scope: review (this branch only), repo (every review of the repo) or user (every repo of the user). ' +
      'historySize: how many earlier versions restore_review can go back to, 0 for none; null removes it so a wider scope applies.',
    {
      scope: z.enum(SETTINGS_SCOPES),
      historySize: z.int().min(0).nullable().optional(),
    },
    async ({ scope, ...change }) => `Saved the ${scope} settings: ${JSON.stringify(await service.settings.set(scope, change))}.`,
  ),
  tool(
    'set_tests',
    'Replace the tests of the review: changed tests and existing tests covering changed code. Summary of what it pins: 10 words max, only when the title is not enough. ' +
      'A test sent back unchanged (file, range, title, summary) keeps its id and verdict. New or changed tests start unjudged. Tests left out are deleted. ' +
      'To change some tests, use update_tests. The reply names the tests that lost their verdict; restore_review undoes the call.',
    { tests: z.array(TestEntrySchema.omit({ id: true, verdict: true })) },
    async ({ tests }) => {
      const before = (await service.read())?.tests ?? []
      const review = await service.setTests(tests)
      const dropped = before.filter(old => !review.tests.some(test => test.id === old.id)).map(test => test.title)
      return undoable(review.revision, dropped.length ? `Deleted or changed ${dropped.length} tests, which lost their verdicts: ${dropped.join(', ')}` : undefined)
    },
  ),
  tool(
    'set_non_critical_files',
    'Replace the list of changed files covered by no review point.',
    { files: z.array(z.string().min(1)) },
    ({ files }) => saved(service.setNonCriticalFiles(files)),
  ),
  tool(
    'list_agent_queue',
    'List what needs the agent: how to handle it, then threads awaiting an answer and threads ready to fix.',
    {},
    async () => `${queueInstructions}\n\n${JSON.stringify(await service.agentQueue(), null, 2)}`,
  ),
  tool('reply_thread', 'Answer or ask a question in a thread, without proposing a fix.', { threadId, text }, ({ threadId, text }) =>
    saved(service.agent.reply(threadId, text)),
  ),
  tool('propose_fix', 'Propose a fix in a thread. The user validates it before you apply it.', { threadId, text }, ({ threadId, text }) =>
    saved(service.agent.propose(threadId, text)),
  ),
  tool(
    'reopen_thread',
    'Withdraw a proposal, validated or not, to discuss further.',
    { threadId, text: text.optional() },
    ({ threadId, text }) => saved(service.agent.reopen(threadId, text)),
  ),
  tool(
    'solve_thread',
    'Close a thread: after its fix is committed, or as an answered question.',
    { threadId, text: text.optional() },
    ({ threadId, text }) => saved(service.agent.solve(threadId, text)),
  ),
  tool(
    'auto_apply_thread',
    'Close a thread whose trivial fix you applied and committed without validation. Flags it auto-applied.',
    { threadId, text },
    ({ threadId, text }) => saved(service.agent.autoApply(threadId, text)),
  ),
  tool(
    'update_review_points',
    'Update review points touched by a fix: items replaces the whole list, itemChanges patch single items. Changed items lose their check. Plain, short words only.',
    {
      points: z.array(
        z
          .object({
            id: z.string(),
            title: z.string().min(1).optional(),
            explanation: z.string().min(1).optional(),
            items: z.array(ItemSchema).min(1).optional(),
            itemChanges: z
              .array(
                z.object({
                  index: z.int().min(0),
                  title: z.string().min(1).optional(),
                  file: z.string().min(1).optional(),
                  range: LineRangeSchema.optional(),
                  note: z.string().min(1).optional(),
                  markdown: z.string().min(1).optional(),
                  svg: z.string().min(1).optional(),
                  path: z.string().min(1).optional(),
                  steps: z.array(StepSchema).min(1).optional(),
                }),
              )
              .optional()
              .describe('New values for some fields of single items, by index, after items when both are given. The item keeps its kind and other fields.'),
          })
          .superRefine((point, context) => {
            if (point.items) checkSteps({ items: point.items }, context)
            checkPlainText(point, context)
          }),
      ),
    },
    ({ points }) => saved(service.agent.updateReviewPoints(points)),
  ),
  tool(
    'update_tests',
    'Update tests touched by a fix. Changed tests get their verdict reset.',
    {
      tests: z.array(
        z.object({ id: z.string(), range: LineRangeSchema.optional(), title: z.string().min(1).optional(), summary: TestEntrySchema.shape.summary }),
      ),
    },
    ({ tests }) => saved(service.agent.updateTests(tests)),
  ),
]
