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

/** A head-side line range of a file, titled in a few words, with a note on its role in the point. May lie outside the changed hunks, as context. */
export const ChunkSchema = z.object({
  title: z.string().min(1),
  file: z.string().min(1),
  range: LineRangeSchema,
  note: z.string().min(1),
})

/** One step of a point's walkthrough: lights `lines` of chunk `chunk` (0-based), and diagram elements by id. */
export const StepSchema = z.object({
  text: z.string().min(1),
  chunk: z.int().min(0),
  lines: LineRangeSchema,
  nodes: z.array(z.string().min(1)).optional(),
  edges: z.array(z.string().min(1)).optional(),
})

/** The fields of a review point without the walkthrough check, e.g. to derive tool inputs. */
export const ReviewPointFieldsSchema = z.object({
  id: z.string().min(1),
  rank: z.int().min(1),
  title: z.string().min(1),
  explanation: z.string().min(1),
  chunks: z.array(ChunkSchema).min(1),
  /** SVG drawn above the chunks; sanitized before display. */
  diagram: z.string().min(1).optional(),
  steps: z.array(StepSchema).optional(),
  /** Indices of the checked chunks. */
  reviewedChunks: z.array(z.int().min(0)).optional(),
  /** Whether the diagram and walkthrough are checked. */
  visualsReviewed: z.boolean().optional(),
  /** True once every chunk, and the visuals when there are some, is checked. */
  reviewed: z.boolean(),
})

/** Refuses steps pointing at a missing chunk, or at lines outside their chunk. */
export const checkSteps = (point: { chunks: Chunk[]; steps?: Step[] }, context: z.RefinementCtx) => {
  for (const [index, step] of (point.steps ?? []).entries()) {
    const chunk = point.chunks[step.chunk]
    if (!chunk) context.addIssue({ code: 'custom', path: ['steps', index, 'chunk'], message: `no chunk ${step.chunk}` })
    else if (step.lines.start < chunk.range.start || step.lines.end > chunk.range.end) {
      context.addIssue({ code: 'custom', path: ['steps', index, 'lines'], message: `lines must lie inside chunk ${step.chunk}` })
    }
  }
}

/** One concern of the change, explained through ordered chunks across files, optionally a diagram and a walkthrough. */
export const ReviewPointSchema = ReviewPointFieldsSchema.superRefine(checkSteps)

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
  verdict: z.enum(['none', 'ok', 'challenged']),
})

/** A thread anchored on a head-side line range of any file. */
export const LineAnchorSchema = z.object({
  file: z.string().min(1),
  range: LineRangeSchema,
  snippet: z.string(),
})

/** A thread anchored on a test of the review, opened by challenging it. */
export const TestAnchorSchema = z.object({ testId: z.string().min(1) })

export const AnchorSchema = z.union([LineAnchorSchema, TestAnchorSchema])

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
  /** `draft`: a batched comment the agent does not see until its batch is submitted. */
  status: z.enum(['draft', 'open', 'proposed', 'validated', 'solved']),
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
export type Step = z.infer<typeof StepSchema>
export type ReviewPoint = z.infer<typeof ReviewPointSchema>
export type TestEntry = z.infer<typeof TestEntrySchema>
export type LineAnchor = z.infer<typeof LineAnchorSchema>
export type TestAnchor = z.infer<typeof TestAnchorSchema>
export type Anchor = z.infer<typeof AnchorSchema>
export type Verdict = TestEntry['verdict']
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

type LegacyTest = { reviewed?: boolean; verdict?: unknown }

/** Gives each test of an older document a verdict: `ok` when it was reviewed, `none` otherwise. */
const migrateTests = (input: object) => {
  if (!('tests' in input) || !Array.isArray(input.tests)) return input
  return {
    ...input,
    tests: (input.tests as LegacyTest[]).map(test => {
      if (typeof test !== 'object' || test === null || 'verdict' in test || !('reviewed' in test)) return test
      const { reviewed, ...rest } = test
      return { ...rest, verdict: reviewed ? 'ok' : 'none' }
    }),
  }
}

/** Turns each critical part of an older review document into a one-chunk point. Other values pass through. */
const migrateParts = (input: object) => {
  if (!('criticalParts' in input) || 'points' in input) return input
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

type LegacyChunk = { title?: string; file: string }

/** Titles each untitled chunk of an older document with its file name. */
const migrateChunkTitles = (input: object) => {
  if (!('points' in input) || !Array.isArray(input.points)) return input
  const titled = (chunk: LegacyChunk) => ('title' in chunk || typeof chunk.file !== 'string' ? chunk : { ...chunk, title: chunk.file.split('/').at(-1) })
  return {
    ...input,
    points: (input.points as { chunks?: unknown }[]).map(point =>
      typeof point === 'object' && point !== null && Array.isArray(point.chunks) ? { ...point, chunks: (point.chunks as LegacyChunk[]).map(titled) } : point,
    ),
  }
}

type LegacyPoint = { reviewed?: unknown; reviewedChunks?: unknown; chunks?: unknown }

/** Gives each reviewed point of an older document, checked as a whole, all its items checked. */
const migrateItemChecks = (input: object) => {
  if (!('points' in input) || !Array.isArray(input.points)) return input
  const checked = (point: LegacyPoint) =>
    point.reviewed === true && point.reviewedChunks === undefined && Array.isArray(point.chunks)
      ? { ...point, reviewedChunks: point.chunks.map((_, index) => index), visualsReviewed: true }
      : point
  return { ...input, points: (input.points as LegacyPoint[]).map(point => (typeof point === 'object' && point !== null ? checked(point) : point)) }
}

/** Brings an older review document to the current shape; other values pass through. */
const migrate = (document: unknown) => {
  if (typeof document !== 'object' || document === null) return document
  return migrateItemChecks(migrateChunkTitles(migrateParts(migrateTests(document))))
}

/**
 * Validates an unknown value as a review document. An older document with critical parts gets one point per part,
 * its tests get a verdict (`ok` when checked as reviewed), and its untitled chunks their file name as title.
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
    readonly kind: 'review point' | 'chunk' | 'test',
    readonly id: string,
  ) {
    super(`No ${kind} ${id}`)
    this.name = 'UnknownEntryError'
  }
}

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/** True when both lists hold the same chunks in the same order. */
export const sameChunks = (a: readonly Chunk[], b: readonly Chunk[]) => a.length === b.length && a.every((chunk, index) => sameChunk(chunk, b[index]))

/** True when both chunks show the same lines of the same file with the same note. */
export const sameChunk = (a: Chunk, b: Chunk) => a.file === b.file && sameRange(a.range, b.range) && a.note === b.note

type PointItems = Pick<ReviewPoint, 'chunks' | 'diagram' | 'steps' | 'reviewedChunks' | 'visualsReviewed'>

/** Whether the point has a diagram or walkthrough to check. */
export const hasVisuals = (point: Pick<ReviewPoint, 'diagram' | 'steps'>) => !!point.diagram || !!point.steps?.length

/** Whether chunk `index` of the point is checked. */
export const isChunkReviewed = (point: Pick<ReviewPoint, 'reviewedChunks'>, index: number) => point.reviewedChunks?.includes(index) ?? false

/** The point with its item checks tidied and `reviewed` set: every chunk checked, and the visuals when there are some. */
export const withReviewState = <Point extends PointItems>(point: Point) => {
  const reviewedChunks = point.chunks.flatMap((_, index) => (isChunkReviewed(point, index) ? [index] : []))
  const visualsReviewed = hasVisuals(point) ? !!point.visualsReviewed : undefined
  const reviewed = reviewedChunks.length === point.chunks.length && (visualsReviewed ?? true)
  return { ...point, reviewedChunks, visualsReviewed, reviewed }
}

/** Checks or unchecks every chunk and the visuals of the point. */
export const setPointReviewed = <Point extends PointItems>(point: Point, reviewed: boolean) =>
  withReviewState({ ...point, reviewedChunks: reviewed ? point.chunks.map((_, index) => index) : [], visualsReviewed: reviewed })

/** Checks or unchecks one chunk of the point. */
export const setChunkReviewed = <Point extends PointItems>(point: Point, index: number, reviewed: boolean) =>
  withReviewState({ ...point, reviewedChunks: reviewed ? [...(point.reviewedChunks ?? []), index] : (point.reviewedChunks ?? []).filter(other => other !== index) })

/** Checks or unchecks the diagram and walkthrough of the point. */
export const setVisualsReviewed = <Point extends PointItems>(point: Point, reviewed: boolean) => withReviewState({ ...point, visualsReviewed: reviewed })

const sameVisuals = (a: Pick<ReviewPoint, 'diagram' | 'steps'>, b: Pick<ReviewPoint, 'diagram' | 'steps'>) =>
  a.diagram === b.diagram && JSON.stringify(a.steps ?? []) === JSON.stringify(b.steps ?? [])

/** `next` keeping the checks of `previous` that still hold: a chunk identical to a checked one stays checked, unchanged visuals stay checked. */
export const carryChecks = <Point extends Omit<PointItems, 'reviewedChunks' | 'visualsReviewed'>>(previous: PointItems | undefined, next: Point) =>
  withReviewState({
    ...next,
    reviewedChunks: next.chunks.flatMap((chunk, index) =>
      previous?.chunks.some((old, oldIndex) => isChunkReviewed(previous, oldIndex) && sameChunk(old, chunk)) ? [index] : [],
    ),
    visualsReviewed: !!previous?.visualsReviewed && sameVisuals(previous, next),
  })

const applyChanges = <Entry extends { id: string }, Change extends { id: string }>(
  kind: UnknownEntryError['kind'],
  entries: Entry[],
  changes: Change[],
  isTouched: (entry: Entry, change: Change) => boolean,
  reset: (entry: Entry) => Entry,
) => {
  const byId = new Map(changes.map(change => [change.id, change]))
  for (const id of byId.keys()) {
    if (!entries.some(entry => entry.id === id)) throw new UnknownEntryError(kind, id)
  }
  return entries.map(entry => {
    const change = byId.get(entry.id)
    if (!change) return entry
    const defined = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))
    const changed = { ...entry, ...defined }
    return isTouched(entry, change) ? reset(changed) : changed
  })
}

/**
 * Updates review points after a fix. Changed chunks lose their check, and so do the visuals when the diagram or steps change.
 * Throws `UnknownEntryError` on an unknown id, leaving the review unchanged.
 */
export const updateReviewPoints = (
  review: Review,
  changes: { id: string; title?: string; explanation?: string; chunks?: Chunk[]; diagram?: string; steps?: Step[] }[],
) => {
  const byId = new Map(changes.map(change => [change.id, change]))
  for (const id of byId.keys()) {
    if (!review.points.some(point => point.id === id)) throw new UnknownEntryError('review point', id)
  }
  return {
    ...review,
    points: review.points.map(point => {
      const change = byId.get(point.id)
      if (!change) return point
      const defined = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined))
      return carryChecks(point, { ...point, ...defined })
    }),
  }
}

/**
 * Updates tests after a fix. A test whose range, title or summary changes gets its verdict reset to `none`.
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
    test => ({ ...test, verdict: 'none' as const }),
  ),
})
