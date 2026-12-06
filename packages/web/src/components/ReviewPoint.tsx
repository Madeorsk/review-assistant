import { isUnchangedChunk, type Chunk, type DiffFile, type Review, type ReviewPoint as Point } from '@review-assistant/core'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { api, useFileText } from '../api.ts'
import { Check } from './Check.tsx'
import { CommentableCode } from './CommentableCode.tsx'
import type { Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { useNavigableCard } from './useNavigation.ts'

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
  review,
  files,
  navigation,
  openInEditor,
  act,
}: Shared & { chunk: Chunk; step: number; total: number; focused: boolean; commentSignal?: number }) => {
  const text = useFileText(chunk.file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, chunk.file)
  const label = `${chunk.file}:${chunk.range.start}-${chunk.range.end}`

  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [focused])

  return (
    <section ref={cardRef} aria-label={`Chunk ${step} of ${total}: ${label}`} className="grid gap-2 rounded-xl border bg-card p-3">
      <header className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="rounded-full border px-2 font-mono text-[11px] text-muted-foreground">{`${step}/${total}`}</span>
        <span className="font-mono text-xs">{label}</span>
        {isUnchangedChunk(files, chunk) ? <span className="rounded-full bg-muted px-2 text-[11px] text-muted-foreground">context</span> : null}
        {openInEditor ? (
          <span className="ml-auto">
            <OpenInEditor file={chunk.file} line={chunk.range.start} />
          </span>
        ) : null}
        <p className="basis-full text-sm text-muted-foreground">{chunk.note}</p>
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
  const collapsed = point.reviewed && !isOpened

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
      {collapsed
        ? null
        : point.chunks.map((chunk, index) => (
            <ChunkCard
              key={`${index}:${chunk.file}:${chunk.range.start}`}
              chunk={chunk}
              step={index + 1}
              total={point.chunks.length}
              focused={focused && focusedChunk === index}
              commentSignal={index === (focusedChunk ?? 0) ? commentSignal : undefined}
              {...shared}
            />
          ))}
    </article>
  )
}
