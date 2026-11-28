import { z } from 'zod'

const SUMMARY_MAX_WORDS = 10

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

/** Inclusive 1-based line range on the head side of the diff. */
export const LineRangeSchema = z
  .object({
    start: z.int().min(1),
    end: z.int().min(1),
  })
  .refine(range => range.end >= range.start, { message: 'end must not precede start', path: ['end'] })

export const CriticalPartSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  range: LineRangeSchema,
  symbol: z.string().min(1).optional(),
  rank: z.int().min(1),
  reason: z.string().min(1),
  reviewed: z.boolean(),
})

export const TestEntrySchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  range: LineRangeSchema,
  title: z.string().min(1),
  summary: z
    .string()
    .min(1)
    .refine(summary => wordCount(summary) <= SUMMARY_MAX_WORDS, {
      message: `summary must be ${SUMMARY_MAX_WORDS} words or fewer`,
    })
    .optional(),
  reviewed: z.boolean(),
})

export const AnchorSchema = z.object({
  file: z.string().min(1),
  range: LineRangeSchema,
  snippet: z.string(),
})

export const MessageSchema = z.object({
  id: z.string().min(1),
  author: z.enum(['user', 'agent']),
  text: z.string().min(1),
  at: z.iso.datetime(),
})

export const ThreadSchema = z.object({
  id: z.string().min(1),
  anchor: AnchorSchema,
  kind: z.enum(['live', 'batched']),
  status: z.enum(['open', 'proposed', 'validated', 'solved']),
  applyNow: z.boolean(),
  autoApplied: z.boolean(),
  messages: z.array(MessageSchema),
})

/** A submitted set of validated batched threads, fixed together by the agent. */
export const BatchSchema = z.object({
  id: z.string().min(1),
  threadIds: z.array(z.string().min(1)).min(1),
  submittedAt: z.iso.datetime(),
})

export const ReviewSchema = z.object({
  branch: z.string().min(1),
  base: z.string().min(1),
  head: z.string().min(1),
  criticalParts: z.array(CriticalPartSchema),
  tests: z.array(TestEntrySchema),
  nonCriticalFiles: z.array(z.string().min(1)),
  threads: z.array(ThreadSchema),
  batches: z.array(BatchSchema),
  revision: z.int().min(0),
})

export type LineRange = z.infer<typeof LineRangeSchema>
export type CriticalPart = z.infer<typeof CriticalPartSchema>
export type TestEntry = z.infer<typeof TestEntrySchema>
export type Anchor = z.infer<typeof AnchorSchema>
export type Message = z.infer<typeof MessageSchema>
export type Thread = z.infer<typeof ThreadSchema>
export type Batch = z.infer<typeof BatchSchema>
export type Review = z.infer<typeof ReviewSchema>

/** Thrown by `parseReview` on an invalid document. `path` is dotted, e.g. `threads.0.anchor.range.end`. */
export class InvalidReviewError extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`Invalid review at ${path || '(root)'}: ${reason}`)
    this.name = 'InvalidReviewError'
  }
}

/**
 * Validates an unknown value as a review document.
 * Throws `InvalidReviewError` naming the first failing path.
 */
export const parseReview = (input: unknown) => {
  const result = ReviewSchema.safeParse(input)
  if (result.success) return result.data
  const [issue] = result.error.issues
  throw new InvalidReviewError(issue.path.join('.'), issue.message)
}
