import { isUnchangedChunk, type Chunk, type DiffFile, type LineRange, type Review, type ReviewPoint as Point } from '@review-assistant/core'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api, useFileText } from '../api.ts'
import { Check } from './Check.tsx'
import { Diagram } from './Diagram.tsx'
import { CommentableCode } from './CommentableCode.tsx'
import type { Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { useNavigableCard } from './useNavigation.ts'
import { Walkthrough } from './Walkthrough.tsx'

type Shared = {
  review: Review
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  openInEditor: boolean
  act: (action: () => Promise<unknown>) => void
}

const ChunkCard = ({
  chunk,
  step,
  total,
  focused,
  commentSignal,
  highlight,
  review,
  files,
  navigation,
  openInEditor,
  act,
}: Shared & { chunk: Chunk; step: number; total: number; focused: boolean; commentSignal?: number; highlight?: LineRange }) => {
  const text = useFileText(chunk.file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, chunk.file)
  const label = `${chunk.file}:${chunk.range.start}-${chunk.range.end}`

  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focused])

  return (
    <section
      ref={cardRef}
      aria-label={`Chunk ${step} of ${total}: ${label}`}
      className={cn('grid gap-2 rounded-xl border bg-card p-3 transition-shadow', highlight && 'ring-2 ring-amber-400/60')}
    >
      <header className="grid gap-1">
        <div className="flex items-center gap-2.5">
          <span className="rounded-full border px-2 font-mono text-[11px] leading-5 text-muted-foreground">{`${step}/${total}`}</span>
          <h3 className="text-base leading-6 font-semibold tracking-tight">{chunk.title}</h3>
          {isUnchangedChunk(files, chunk) ? <span className="rounded-full bg-muted px-2 text-[11px] leading-5 text-muted-foreground">context</span> : null}
          {openInEditor ? (
            <span className="ml-auto">
              <OpenInEditor file={chunk.file} line={chunk.range.start} />
            </span>
          ) : null}
        </div>
        <span className="font-mono text-xs text-muted-foreground">{label}</span>
        <p className="text-sm text-muted-foreground">{chunk.note}</p>
      </header>
      {text === undefined ? null : (
        <CommentableCode
          review={review}
          file={chunk.file}
          text={text}
          hunks={files.find(file => file.path === chunk.file)?.hunks ?? []}
          range={chunk.range}
          extensions={navigation?.extensionsFor(chunk.file)}
          onView={onView}
          act={act}
          commentSignal={commentSignal}
          highlight={highlight}
        />
      )}
    </section>
  )
}

/**
 * A review point: title, explanation, reviewed check, then each chunk as code limited to its lines,
 * where lines can be selected to comment and threads show under their lines.
 * Its check calls `onCheck` when given, else saves the reviewed state. Once reviewed it collapses to its title row, which its chevron can reopen. Not `focused`, it fades; a press focuses it.
 * Becoming focused scrolls it into view, or `focusedChunk` to that chunk.
 * Each new `commentSignal` opens a comment on the whole focused chunk, the first by default.
 * With a diagram or walkthrough steps, they sit in a sticky column beside the chunks; Left and Right step while focused, outside code.
 */
export const ReviewPoint = ({
  point,
  focused = true,
  onFocus,
  onCheck,
  focusedChunk,
  commentSignal,
  ...shared
}: Shared & { point: Point; focused?: boolean; onFocus?: () => void; onCheck?: (checked: boolean) => void; focusedChunk?: number; commentSignal?: number }) => {
  const article = useRef<HTMLElement>(null)
  const [isOpened, setIsOpened] = useState(false)
  const [step, setStep] = useState<number | null>(null)
  const collapsed = point.reviewed && !isOpened
  const steps = point.steps ?? []
  const active = step === null ? undefined : steps[step]
  const hasVisuals = !!point.diagram || steps.length > 0

  useEffect(() => {
    if (!focused || collapsed || !steps.length) return
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof Element && target.closest('input, textarea, select, .cm-editor')) return
      if (event.key === 'ArrowRight') setStep(current => (current === null ? 0 : Math.min(current + 1, steps.length - 1)))
      else if (event.key === 'ArrowLeft') setStep(current => (current ? current - 1 : current))
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focused, collapsed, steps.length])

  useEffect(() => {
    if (!point.reviewed) setIsOpened(false)
  }, [point.reviewed])

  useEffect(() => {
    if (focused && focusedChunk === undefined && onFocus) article.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focused])

  return (
    <article
      ref={article}
      aria-label={point.title}
      aria-current={focused || undefined}
      onMouseDown={() => !focused && onFocus?.()}
      className={cn(
        'grid scroll-mt-6 gap-4 border-l-4 pl-5 transition-opacity duration-200',
        focused ? 'border-primary opacity-100' : 'cursor-pointer border-transparent opacity-35 hover:opacity-70',
      )}
    >
      <header className="grid gap-1.5">
        <div className="flex items-center gap-3">
          {point.reviewed ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={collapsed ? 'Show point' : 'Hide point'}
              aria-expanded={!collapsed}
              onClick={() => setIsOpened(opened => !opened)}
            >
              {collapsed ? <ChevronRight /> : <ChevronDown />}
            </Button>
          ) : null}
          <h2 className={cn('font-semibold tracking-tight', focused ? 'text-xl' : 'text-lg', collapsed && 'text-muted-foreground')}>{`#${point.rank} ${point.title}`}</h2>
          <span className="ml-auto">
            <Check label="Reviewed" checked={point.reviewed} onChange={checked => (onCheck ? onCheck(checked) : shared.act(() => api.setReviewed(point.id, checked)))} />
          </span>
        </div>
        {collapsed ? null : <p className="max-w-[70ch] text-sm text-muted-foreground">{point.explanation}</p>}
      </header>
      {collapsed ? null : (
        <div className={cn('grid gap-4', hasVisuals && 'xl:grid-cols-[minmax(0,1fr)_minmax(20rem,28rem)] xl:items-start')}>
          {hasVisuals ? (
            <aside className="grid gap-3 xl:sticky xl:top-4 xl:order-last">
              {point.diagram ? <Diagram svg={point.diagram} nodes={active?.nodes} edges={active?.edges} /> : null}
              {steps.length ? <Walkthrough steps={steps} step={step} onStep={setStep} /> : null}
            </aside>
          ) : null}
          <div className="grid min-w-0 gap-4">
            {point.chunks.map((chunk, index) => (
              <ChunkCard
                key={`${index}:${chunk.file}:${chunk.range.start}`}
                chunk={chunk}
                step={index + 1}
                total={point.chunks.length}
                focused={focused && focusedChunk === index}
                commentSignal={index === (focusedChunk ?? 0) ? commentSignal : undefined}
                highlight={active?.chunk === index ? active.lines : undefined}
                {...shared}
              />
            ))}
          </div>
        </div>
      )}
    </article>
  )
}
