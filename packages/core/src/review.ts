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

/** A head-side line range of a file with a note on its role in the point. May lie outside the changed hunks, as context. */
export const ChunkSchema = z.object({
  file: z.string().min(1),
  range: LineRangeSchema,
  note: z.string().min(1),
})

/** One concern of the change, explained through ordered chunks across files. */
export const ReviewPointSchema = z.object({
  id: z.string().min(1),
  rank: z.int().min(1),
  title: z.string().min(1),
  explanation: z.string().min(1),
  chunks: z.array(ChunkSchema).min(1),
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
  points: z.array(ReviewPointSchema),
  tests: z.array(TestEntrySchema),
  nonCriticalFiles: z.array(z.string().min(1)),
  threads: z.array(ThreadSchema),
  batches: z.array(BatchSchema),
  revision: z.int().min(0),
})

export type LineRange = z.infer<typeof LineRangeSchema>
export type Chunk = z.infer<typeof ChunkSchema>
export type ReviewPoint = z.infer<typeof ReviewPointSchema>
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

type LegacyPart = { id: string; file: string; range: LineRange; symbol?: string; rank: number; reason: string; reviewed: boolean }

/** Turns each critical part of an older review document into a one-chunk point. Other values pass through. */
const migrate = (input: unknown) => {
  if (typeof input !== 'object' || input === null || !('criticalParts' in input) || 'points' in input) return input
  const { criticalParts, ...rest } = input as { criticalParts: unknown }
  if (!Array.isArray(criticalParts)) return input
  return {
    ...rest,
    points: (criticalParts as LegacyPart[]).map(part => ({
      id: part.id,
      rank: part.rank,
      title: part.symbol ?? part.file,
      explanation: part.reason,
      chunks: [{ file: part.file, range: part.range, note: part.reason }],
      reviewed: part.reviewed,
    })),
  }
}

/**
 * Validates an unknown value as a review document. An older document with critical parts gets one point per part.
 * Throws `InvalidReviewError` naming the first failing path.
 */
export const parseReview = (input: unknown) => {
  const result = ReviewSchema.safeParse(migrate(input))
  if (result.success) return result.data
  const [issue] = result.error.issues
  throw new InvalidReviewError(issue.path.join('.'), issue.message)
}

export class UnknownEntryError extends Error {
  constructor(
    readonly kind: 'review point' | 'test',
    readonly id: string,
  ) {
    super(`No ${kind} ${id}`)
    this.name = 'UnknownEntryError'
  }
}

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/** True when both lists hold the same chunks in the same order. */
export const sameChunks = (a: readonly Chunk[], b: readonly Chunk[]) =>
  a.length === b.length && a.every((chunk, index) => chunk.file === b[index].file && sameRange(chunk.range, b[index].range) && chunk.note === b[index].note)

const applyChanges = <Entry extends { id: string; reviewed: boolean }, Change extends { id: string }>(
  kind: UnknownEntryError['kind'],
  entries: Entry[],
  changes: Change[],
  isTouched: (entry: Entry, change: Change) => boolean,
) => {
  const byId = new Map(changes.map(change => [change.id, change]))
  for (const id of byId.keys()) {
    if (!entries.some(entry => entry.id === id)) throw new UnknownEntryError(kind, id)
  }
  return entries.map(entry => {
    const change = byId.get(entry.id)
    if (!change) return entry
    const defined = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))
    return { ...entry, ...defined, reviewed: entry.reviewed && !isTouched(entry, change) }
  })
}

/**
 * Updates review points after a fix. A point whose chunks change loses its "reviewed" check.
 * Throws `UnknownEntryError` on an unknown id, leaving the review unchanged.
 */
export const updateReviewPoints = (review: Review, changes: { id: string; title?: string; explanation?: string; chunks?: Chunk[] }[]) => ({
  ...review,
  points: applyChanges('review point', review.points, changes, (point, change) => change.chunks !== undefined && !sameChunks(point.chunks, change.chunks)),
})

/**
 * Updates tests after a fix. A test whose range, title or summary changes loses its "reviewed" check.
 * Throws `UnknownEntryError` on an unknown id, leaving the review unchanged.
 */
export const updateTests = (review: Review, changes: { id: string; range?: LineRange; title?: string; summary?: string }[]) => ({
  ...review,
  tests: applyChanges(
    'test',
    review.tests,
    changes,
    (test, change) =>
      (change.range !== undefined && !sameRange(test.range, change.range)) ||
      (change.title !== undefined && change.title !== test.title) ||
      (change.summary !== undefined && change.summary !== test.summary),
  ),
})
