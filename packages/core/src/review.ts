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

const title = z.string().min(1)
const note = z.string().min(1)

/** A head-side line range of a file with a note on its role in the point. May lie outside the changed hunks, as context. */
export const CodeItemSchema = z.object({ kind: z.literal('code'), title, file: z.string().min(1), range: LineRangeSchema, note })

/** An SVG diagram, sanitized before display. */
export const DiagramItemSchema = z.object({ kind: z.literal('diagram'), title, svg: z.string().min(1), note: note.optional() })

/** An image file of the repo, by its repo-relative path. */
export const ImageItemSchema = z.object({ kind: z.literal('image'), title, path: z.string().min(1), note: note.optional() })

/** A short explanation in Markdown. */
export const TextItemSchema = z.object({ kind: z.literal('text'), title, markdown: z.string().min(1) })

/** One step of a walkthrough: lights `lines` of the point's code item `item` (0-based), and elements of the walkthrough's SVG by id. */
export const StepSchema = z.object({
  text: z.string().min(1),
  item: z.int().min(0),
  lines: LineRangeSchema,
  nodes: z.array(z.string().min(1)).optional(),
  edges: z.array(z.string().min(1)).optional(),
})

/** Steps played one after the other over the point's code items, and over its own SVG when it has one. */
export const WalkthroughItemSchema = z.object({
  kind: z.literal('walkthrough'),
  title,
  note: note.optional(),
  svg: z.string().min(1).optional(),
  steps: z.array(StepSchema).min(1),
})

/** One thing to review in a point, checked on its own. */
export const ItemSchema = z.discriminatedUnion('kind', [CodeItemSchema, DiagramItemSchema, ImageItemSchema, TextItemSchema, WalkthroughItemSchema])

/** The fields of a review point without the walkthrough check, e.g. to derive tool inputs. */
export const ReviewPointFieldsSchema = z.object({
  id: z.string().min(1),
  rank: z.int().min(1),
  title: z.string().min(1),
  explanation: z.string().min(1),
  items: z.array(ItemSchema).min(1),
  /** Indices of the checked items. */
  reviewedItems: z.array(z.int().min(0)).optional(),
  /** True once every item is checked. */
  reviewed: z.boolean(),
})

/** Refuses a walkthrough step pointing at an item that is not a code item of the point, or at lines outside it. */
export const checkSteps = (point: { items: Item[] }, context: z.RefinementCtx) => {
  for (const [itemIndex, item] of point.items.entries()) {
    if (item.kind !== 'walkthrough') continue
    for (const [index, step] of item.steps.entries()) {
      const target = point.items[step.item]
      const path = ['items', itemIndex, 'steps', index]
      if (target?.kind !== 'code') context.addIssue({ code: 'custom', path: [...path, 'item'], message: `item ${step.item} is not a code item` })
      else if (step.lines.start < target.range.start || step.lines.end > target.range.end) {
        context.addIssue({ code: 'custom', path: [...path, 'lines'], message: `lines must lie inside item ${step.item}` })
      }
    }
  }
}

/** Most words a point explanation may hold when the agent writes it. */
export const MAX_EXPLANATION_WORDS = 40
/** Most words an item note or a walkthrough step may hold when the agent writes it. */
export const MAX_NOTE_WORDS = 25
/** Most words a text item may hold when the agent writes it. */
export const MAX_TEXT_WORDS = 80

/**
 * Refuses text too long to read at a glance: explanations over 40 words, notes and steps over 25, text items over 80.
 * For what the agent writes; stored reviews are not held to it.
 */
export const checkPlainText = (point: { explanation?: string; items?: Item[]; itemChanges?: ItemText[] }, context: z.RefinementCtx) => {
  const limit = (text: string | undefined, max: number, path: (string | number)[]) => {
    if (text !== undefined && wordCount(text) > max) context.addIssue({ code: 'custom', path, message: `keep it under ${max} words, in plain words` })
  }
  limit(point.explanation, MAX_EXPLANATION_WORDS, ['explanation'])
  for (const key of ['items', 'itemChanges'] as const) {
    const texts: ItemText[] = point[key] ?? []
    for (const [index, item] of texts.entries()) {
      limit(item.markdown, MAX_TEXT_WORDS, [key, index, 'markdown'])
      limit(item.note, MAX_NOTE_WORDS, [key, index, 'note'])
      for (const [step, { text }] of (item.steps ?? []).entries()) limit(text, MAX_NOTE_WORDS, [key, index, 'steps', step, 'text'])
    }
  }
}

/** The text fields of an item, or of a change to one. */
type ItemText = { markdown?: string; note?: string; steps?: { text: string }[] }

/** One concern of the change, explained through ordered items of any kind: code, diagrams, images, walkthroughs, text. */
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

/** A thread anchored on a whole text, diagram, image or walkthrough item of a review point. `title` names the item, and the step played, when the thread was opened. */
export const ItemAnchorSchema = z.object({ pointId: z.string().min(1), item: z.int().min(0), title: z.string().min(1) })

export const AnchorSchema = z.union([LineAnchorSchema, TestAnchorSchema, ItemAnchorSchema])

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
export type CodeItem = z.infer<typeof CodeItemSchema>
export type Item = z.infer<typeof ItemSchema>
export type Step = z.infer<typeof StepSchema>
export type ReviewPoint = z.infer<typeof ReviewPointSchema>
export type TestEntry = z.infer<typeof TestEntrySchema>
export type LineAnchor = z.infer<typeof LineAnchorSchema>
export type TestAnchor = z.infer<typeof TestAnchorSchema>
export type ItemAnchor = z.infer<typeof ItemAnchorSchema>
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

type LegacyChunkPoint = {
  chunks: object[]
  diagram?: string
  steps?: { chunk: number }[]
  reviewedChunks?: number[]
  visualsReviewed?: boolean
}

/** Turns the chunks of an older point into code items, and its diagram and steps into a diagram and a walkthrough item, keeping the checks. */
const migrateItems = (input: object) => {
  if (!('points' in input) || !Array.isArray(input.points)) return input
  const itemized = (point: LegacyChunkPoint) => {
    const { chunks, diagram, steps, reviewedChunks, visualsReviewed, ...rest } = point
    const items: object[] = chunks.map(chunk => ({ kind: 'code', ...chunk }))
    const visuals: number[] = []
    if (diagram && !steps?.length) visuals.push(items.push({ kind: 'diagram', title: 'Diagram', svg: diagram }) - 1)
    if (steps?.length) {
      const walkthrough = { kind: 'walkthrough', title: 'Walkthrough', svg: diagram, steps: steps.map(({ chunk, ...step }) => ({ ...step, item: chunk })) }
      visuals.push(items.push(walkthrough) - 1)
    }
    return { ...rest, items, reviewedItems: [...(reviewedChunks ?? []), ...(visualsReviewed ? visuals : [])] }
  }
  return {
    ...input,
    points: (input.points as object[]).map(point =>
      typeof point === 'object' && point !== null && 'chunks' in point && Array.isArray(point.chunks) && !('items' in point) ? itemized(point as LegacyChunkPoint) : point,
    ),
  }
}

/** Brings an older review document to the current shape; other values pass through. */
const migrate = (document: unknown) => {
  if (typeof document !== 'object' || document === null) return document
  return migrateItems(migrateItemChecks(migrateChunkTitles(migrateParts(migrateTests(document)))))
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
    readonly kind: 'review point' | 'item' | 'test',
    readonly id: string,
  ) {
    super(`No ${kind} ${id}`)
    this.name = 'UnknownEntryError'
  }
}

const sameRange = (a: LineRange, b: LineRange) => a.start === b.start && a.end === b.end

/** True when both items are the same kind with the same content. */
export const sameItem = (a: Item, b: Item) => JSON.stringify(a) === JSON.stringify(b)

type PointItems = Pick<ReviewPoint, 'items' | 'reviewedItems'>

/** Whether item `index` of the point is checked. */
export const isItemReviewed = (point: Pick<ReviewPoint, 'reviewedItems'>, index: number) => point.reviewedItems?.includes(index) ?? false

/** The point with its item checks tidied and `reviewed` set once every item is checked. */
export const withReviewState = <Point extends PointItems>(point: Point) => {
  const reviewedItems = point.items.flatMap((_, index) => (isItemReviewed(point, index) ? [index] : []))
  return { ...point, reviewedItems, reviewed: reviewedItems.length === point.items.length }
}

/** Checks or unchecks every item of the point. */
export const setPointReviewed = <Point extends PointItems>(point: Point, reviewed: boolean) =>
  withReviewState({ ...point, reviewedItems: reviewed ? point.items.map((_, index) => index) : [] })

/** Checks or unchecks one item of the point. */
export const setItemReviewed = <Point extends PointItems>(point: Point, index: number, reviewed: boolean) =>
  withReviewState({ ...point, reviewedItems: reviewed ? [...(point.reviewedItems ?? []), index] : (point.reviewedItems ?? []).filter(other => other !== index) })

/** `next` keeping the checks of `previous` that still hold: an item identical to a checked one stays checked. */
export const carryChecks = <Point extends Omit<PointItems, 'reviewedItems'>>(previous: PointItems | undefined, next: Point) =>
  withReviewState({
    ...next,
    reviewedItems: next.items.flatMap((item, index) =>
      previous?.items.some((old, oldIndex) => isItemReviewed(previous, oldIndex) && sameItem(old, item)) ? [index] : [],
    ),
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

/** New values for some fields of item `index` of a point. Its kind stays. */
export type ItemChange = {
  index: number
  title?: string
  file?: string
  range?: LineRange
  note?: string
  markdown?: string
  svg?: string
  path?: string
  steps?: Step[]
}

const ITEM_SCHEMAS = { code: CodeItemSchema, diagram: DiagramItemSchema, image: ImageItemSchema, text: TextItemSchema, walkthrough: WalkthroughItemSchema }

/** `items` with each change merged into its item. Throws on an unknown index, or on a field the item's kind lacks. */
const applyItemChanges = (pointId: string, items: Item[], changes: ItemChange[]) => {
  const next = [...items]
  for (const { index, ...fields } of changes) {
    const item = next[index]
    if (!item) throw new UnknownEntryError('item', `${index} of point ${pointId}`)
    const schema = ITEM_SCHEMAS[item.kind]
    const defined = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
    const foreign = Object.keys(defined).filter(key => !(key in schema.shape))
    if (foreign.length) throw new Error(`Item ${index} of point ${pointId} is a ${item.kind} item, without ${foreign.join(', ')}`)
    next[index] = schema.parse({ ...item, ...defined })
  }
  return next
}

/**
 * Updates review points after a fix: `items` replaces the whole list, then `itemChanges` patch single items. Changed items lose their check.
 * Throws `UnknownEntryError` on an unknown id or item index, leaving the review unchanged.
 */
export const updateReviewPoints = (
  review: Review,
  changes: { id: string; title?: string; explanation?: string; items?: Item[]; itemChanges?: ItemChange[] }[],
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
      const { itemChanges, ...fields } = change
      const defined = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
      const items = applyItemChanges(point.id, change.items ?? point.items, itemChanges ?? [])
      return carryChecks(point, { ...point, ...defined, items })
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
