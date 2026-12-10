import { anchorLabel, isItemReviewed, isUnchangedChunk, threadsOnItem, type CodeItem, type DiffFile, type Item, type LineRange, type Review, type ReviewPoint as Point } from '@review-assistant/core'
import { MessageSquarePlus } from 'lucide-react'
import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { scrollIntoViewSteady } from '@/lib/scroll'
import { cn } from '@/lib/utils'
import { api, useFileText } from '../api.ts'
import { Check } from './Check.tsx'
import { CommentableCode } from './CommentableCode.tsx'
import { Diagram } from './Diagram.tsx'
import { Markdown } from './Markdown.tsx'
import type { Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { Composer, ThreadView } from './ThreadView.tsx'
import { useNavigableCard } from './useNavigation.ts'
import { Walkthrough } from './Walkthrough.tsx'

type Shared = {
  review: Review
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  openInEditor: boolean
  act: (action: () => Promise<unknown>) => void
}

const FOCUS_RING = 'outline-2 outline-offset-2 outline-primary'

const KIND_LABEL: Record<Item['kind'], string> = { code: 'code', diagram: 'diagram', image: 'image', text: 'text', walkthrough: 'walkthrough' }

/** How long after a press a new focus counts as made by the pointer, which leaves the scroll where it is. */
const POINTER_FOCUS_MS = 500

let pressedAt = -Infinity

/**
 * Scrolls `ref`'s element into view as it gets focused, unless a press made the focus, the pressed element being in view already.
 * Each new `revealSignal` scrolls it again while focused, a press or not.
 */
const useScrollWhenFocused = (ref: RefObject<HTMLElement | null>, focused: boolean, revealSignal: number | undefined) => {
  const lastReveal = useRef(revealSignal)
  useEffect(() => {
    const revealed = revealSignal !== lastReveal.current
    lastReveal.current = revealSignal
    if (!focused || !ref.current) return
    if (revealed || performance.now() - pressedAt >= POINTER_FOCUS_MS) return scrollIntoViewSteady(ref.current)
  }, [focused, revealSignal])
}

type CardProps = {
  item: Item
  index: number
  total: number
  focused: boolean
  reviewed: boolean
  onCheck: (checked: boolean) => void
  /** Line under the title, e.g. the file and lines of a code item. */
  subtitle?: ReactNode
  /** Buttons beside the check. */
  actions?: ReactNode
  cardRef?: RefObject<HTMLElement | null>
  /** Each new value scrolls a focused card into view again. */
  revealSignal?: number
  children: ReactNode
}

/** The frame every item shares: its number, title, kind, check and note, focused with an outline and scrolled to. */
const ItemCard = ({ item, index, total, focused, reviewed, onCheck, subtitle, actions, cardRef, revealSignal, children }: CardProps) => {
  const ownRef = useRef<HTMLElement>(null)
  const ref = cardRef ?? ownRef
  useScrollWhenFocused(ref, focused, revealSignal)

  return (
    <section
      ref={ref}
      data-item={index}
      data-scan
      aria-label={`Item ${index + 1} of ${total}: ${item.title}`}
      aria-current={focused || undefined}
      className={cn('grid scroll-mt-10 gap-4 rounded-2xl border bg-card p-6', focused && FOCUS_RING)}
    >
      <header className="grid gap-2">
        <div className="flex items-center gap-2.5">
          <span className="rounded-full border px-2 font-mono text-[11px] leading-5 text-muted-foreground">{`${index + 1}/${total}`}</span>
          <h3 className="text-base leading-6 font-semibold tracking-tight">{item.title}</h3>
          <span className="text-[11px] tracking-wide text-muted-foreground uppercase">{KIND_LABEL[item.kind]}</span>
          <span className="ml-auto flex items-center gap-3">
            {actions}
            <Check label="Reviewed" name="Item reviewed" checked={reviewed} onChange={onCheck} />
          </span>
        </div>
        {subtitle}
        {'note' in item && item.note ? <p className="max-w-[70ch] text-[15px] leading-relaxed text-muted-foreground">{item.note}</p> : null}
      </header>
      {children}
    </section>
  )
}

/**
 * A text, diagram, image or walkthrough item card with a Comment button opening a composer, its threads under its content.
 * A comment names the item by `anchorTitle`, its title by default. Each new `commentSignal` opens the composer.
 */
const CommentableItemCard = ({
  pointId,
  review,
  act,
  commentSignal,
  anchorTitle,
  children,
  ...card
}: Omit<CardProps, 'actions'> & Pick<Shared, 'review' | 'act'> & { pointId: string; commentSignal?: number; anchorTitle?: string }) => {
  const [isCommenting, setIsCommenting] = useState(false)
  useEffect(() => {
    if (commentSignal) setIsCommenting(true)
  }, [commentSignal])
  const { item, index } = card
  const title = anchorTitle ?? item.title
  return (
    <ItemCard
      {...card}
      actions={
        <Button type="button" size="sm" variant="outline" aria-expanded={isCommenting} onClick={() => setIsCommenting(open => !open)}>
          <MessageSquarePlus data-icon="inline-start" />
          Comment
        </Button>
      }
    >
      {children}
      {isCommenting ? (
        <Composer
          rangeLabel={`item: ${title}`}
          autoFocus
          onSubmit={comment =>
            act(async () => {
              await api.comment({ anchor: { pointId, item: index, title }, ...comment })
              setIsCommenting(false)
            })
          }
        />
      ) : null}
      {threadsOnItem(review, pointId, index).map(thread => (
        <ThreadView
          key={thread.id}
          thread={thread}
          anchor={anchorLabel(review, thread.anchor)}
          onReply={text => act(() => api.reply(thread.id, text))}
          onValidate={() => act(() => api.validate(thread.id))}
          onApplyNow={applyNow => act(() => api.setApplyNow(thread.id, applyNow))}
          onSolve={() => act(() => api.solve(thread.id))}
        />
      ))}
    </ItemCard>
  )
}

/** The code item a walkthrough step runs through, its lines lit, scrolled inside its own frame. */
const StepCode = ({ item, lines, review, files, navigation, act }: Shared & { item: CodeItem; lines?: LineRange }) => {
  const text = useFileText(item.file, review.head)
  return (
    <div className="grid min-w-0 content-start gap-2">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-medium">{item.title}</span>
        <span className="font-mono text-xs text-muted-foreground">{`${item.file}:${item.range.start}-${item.range.end}`}</span>
      </p>
      <div className="max-h-[70vh] overflow-auto rounded-lg">
        {text === undefined ? null : (
          <CommentableCode
            review={review}
            file={item.file}
            text={text}
            hunks={files.find(file => file.path === item.file)?.hunks ?? []}
            range={item.range}
            extensions={navigation?.extensionsFor(item.file)}
            act={act}
            highlight={lines}
          />
        )}
      </div>
    </div>
  )
}

const CodeItemCard = ({
  item,
  commentSignal,
  review,
  files,
  navigation,
  openInEditor,
  act,
  ...card
}: Shared & Omit<CardProps, 'item' | 'children' | 'cardRef' | 'subtitle' | 'actions'> & { item: CodeItem; commentSignal?: number }) => {
  const text = useFileText(item.file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, item.file)
  return (
    <ItemCard
      {...card}
      item={item}
      cardRef={cardRef}
      subtitle={
        <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          {`${item.file}:${item.range.start}-${item.range.end}`}
          {isUnchangedChunk(files, item) ? <span className="rounded-full bg-muted px-2 font-sans text-[11px] leading-5">context</span> : null}
        </span>
      }
      actions={openInEditor ? <OpenInEditor file={item.file} line={item.range.start} /> : null}
    >
      {text === undefined ? null : (
        <CommentableCode
          review={review}
          file={item.file}
          text={text}
          hunks={files.find(file => file.path === item.file)?.hunks ?? []}
          range={item.range}
          extensions={navigation?.extensionsFor(item.file)}
          onView={onView}
          act={act}
          commentSignal={commentSignal}
        />
      )}
    </ItemCard>
  )
}

/**
 * A review point: title, explanation, reviewed check, then its items in order, each a card checked on its own:
 * code limited to its lines (select lines to comment, threads under their lines), or a diagram, an image, Markdown text or a walkthrough (each with a Comment button, threads under it).
 * A walkthrough shows its diagram and player beside the code item of the current step, lighting the step's lines and its diagram's boxes.
 * The point's check (through `onCheck` when given) checks every item; the point is reviewed once all are. Items check through `onCheckItem` when given.
 * Not `focused`, it fades. A press on an item focuses that item, elsewhere the point. Focused, the header stands out, or the `focusedItem` card,
 * each scrolled into view unless focused by a press.
 * Each new `commentSignal` opens a comment on the focused item, the first code item by default. A comment on a walkthrough names the step played.
 * Each new `revealSignal` scrolls the focused header or card into view again.
 * While focused, Left and Right step the focused walkthrough, or the point's first one, outside code.
 */
export const ReviewPoint = memo(function ReviewPoint({
  point,
  focused = true,
  onFocus,
  onCheck,
  onCheckItem,
  focusedItem,
  commentSignal,
  revealSignal,
  ...shared
}: Shared & {
  point: Point
  focused?: boolean
  onFocus?: (pointId: string, item?: number) => void
  onCheck?: (pointId: string, checked: boolean) => void
  onCheckItem?: (pointId: string, item: number, checked: boolean) => void
  focusedItem?: number
  commentSignal?: number
  revealSignal?: number
}) {
  const article = useRef<HTMLElement>(null)
  const [walk, setWalk] = useState<{ item: number; step: number | null }>()
  const { items } = point
  const headerFocused = focused && focusedItem === undefined
  const commentTarget = focusedItem ?? items.findIndex(item => item.kind === 'code')
  const stepped = focusedItem !== undefined && items[focusedItem]?.kind === 'walkthrough' ? focusedItem : items.findIndex(item => item.kind === 'walkthrough')

  const checkItem = (index: number, checked: boolean) =>
    onCheckItem ? onCheckItem(point.id, index, checked) : shared.act(() => api.setReviewed(point.id, checked, index))

  useEffect(() => {
    const walkthrough = items[stepped]
    if (!focused || walkthrough?.kind !== 'walkthrough') return
    const last = walkthrough.steps.length - 1
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, .cm-editor')) return
      const current = walk?.item === stepped ? walk.step : null
      if (event.key === 'ArrowRight') setWalk({ item: stepped, step: current === null ? 0 : Math.min(current + 1, last) })
      else if (event.key === 'ArrowLeft') setWalk({ item: stepped, step: current ? current - 1 : current })
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focused, stepped, items, walk])

  useScrollWhenFocused(article, headerFocused && !!onFocus, revealSignal)

  return (
    <article
      ref={article}
      aria-label={point.title}
      aria-current={focused || undefined}
      onMouseDown={event => {
        if (!onFocus || !(event.target instanceof Element)) return
        const card = event.target.closest<HTMLElement>('[data-item]')
        if (!card && focused && !event.target.closest('header')) return
        pressedAt = performance.now()
        onFocus(point.id, card ? Number(card.dataset.item) : undefined)
      }}
      className={cn(
        'grid scroll-mt-10 gap-8 transition-opacity duration-200',
        focused ? 'opacity-100' : 'cursor-pointer opacity-35 hover:opacity-70',
      )}
    >
      <header className={cn('-mx-4 grid gap-3 rounded-2xl px-4 py-4 transition-colors', headerFocused && 'bg-primary/[0.07]')}>
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'rounded-lg px-2 font-mono text-sm leading-7 font-semibold tabular-nums',
              headerFocused ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
            )}
          >
            {`#${point.rank}`}
          </span>
          <h2 aria-label={`#${point.rank} ${point.title}`} className="text-2xl font-bold tracking-tight">
            {point.title}
          </h2>
          <span className="ml-auto">
            <Check label="Reviewed" checked={point.reviewed} onChange={checked => (onCheck ? onCheck(point.id, checked) : shared.act(() => api.setReviewed(point.id, checked)))} />
          </span>
        </div>
        <p className="max-w-[65ch] text-base leading-relaxed text-muted-foreground">{point.explanation}</p>
      </header>
      <div className="ml-4 grid min-w-0 gap-8 border-l-2 border-border/70 pl-8">
        {items.map((item, index) => {
          const card = {
            index,
            total: items.length,
            focused: focused && focusedItem === index,
            revealSignal,
            reviewed: isItemReviewed(point, index),
            onCheck: (checked: boolean) => checkItem(index, checked),
          }
          const key = `${index}:${item.kind}:${item.title}`
          if (item.kind === 'code') {
            return (
              <CodeItemCard
                key={key}
                {...card}
                {...shared}
                item={item}
                commentSignal={index === commentTarget ? commentSignal : undefined}
              />
            )
          }
          if (item.kind === 'diagram' || item.kind === 'image' || item.kind === 'text') {
            return (
              <CommentableItemCard
                key={key}
                {...card}
                item={item}
                pointId={point.id}
                review={shared.review}
                act={shared.act}
                commentSignal={index === commentTarget ? commentSignal : undefined}
              >
                {item.kind === 'diagram' ? <Diagram svg={item.svg} /> : null}
                {item.kind === 'image' ? (
                  <img src={`/api/image?path=${encodeURIComponent(item.path)}`} alt={item.title} loading="lazy" className="max-h-[70vh] justify-self-start rounded-lg border" />
                ) : null}
                {item.kind === 'text' ? <Markdown source={item.markdown} /> : null}
              </CommentableItemCard>
            )
          }
          const step = walk?.item === index ? walk.step : null
          const current = step === null ? undefined : item.steps[step]
          const codeIndex = (current ?? item.steps[0]).item
          const code = items[codeIndex]
          return (
            <CommentableItemCard
              key={key}
              {...card}
              item={item}
              pointId={point.id}
              review={shared.review}
              act={shared.act}
              commentSignal={index === commentTarget ? commentSignal : undefined}
              anchorTitle={step === null ? undefined : `${item.title}, step ${step + 1}`}
            >
              <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
                <div className="grid content-start gap-4 self-start lg:sticky lg:top-6">
                  {item.svg ? <Diagram svg={item.svg} nodes={current?.nodes} edges={current?.edges} /> : null}
                  <Walkthrough steps={item.steps} step={step} onStep={next => setWalk({ item: index, step: next })} />
                </div>
                {code?.kind === 'code' ? <StepCode key={codeIndex} {...shared} item={code} lines={current?.lines} /> : null}
              </div>
            </CommentableItemCard>
          )
        })}
      </div>
    </article>
  )
})
