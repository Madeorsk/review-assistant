import { otherFiles, type DiffFile, type Review } from '@review-assistant/core'
import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { scrollIntoViewSteady } from '@/lib/scroll'
import { cn } from '@/lib/utils'
import { useFileText } from '../api.ts'
import { CommentableCode } from './CommentableCode.tsx'
import type { Navigation } from './navigation.ts'
import { useNavigableCard } from './useNavigation.ts'

type Shared = {
  review: Review
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  act: (action: () => Promise<unknown>) => void
}

type Entry = ReturnType<typeof otherFiles>[number]

/** Head lines from the first change of the file to its last, so its code opens on what changed; the whole file without changes. */
const changedRange = (file: DiffFile | undefined) => {
  const hunks = file?.hunks.filter(hunk => hunk.newLines > 0) ?? []
  if (!hunks.length) return undefined
  return { start: Math.min(...hunks.map(hunk => hunk.newStart)), end: Math.max(...hunks.map(hunk => hunk.newStart + hunk.newLines - 1)) }
}

/** The changes of one file at HEAD, threads included; a line instead for a deleted or binary file. */
const FileChanges = ({ entry, review, files, navigation, act }: Shared & { entry: Entry }) => {
  const diff = files.find(file => file.path === entry.path)
  const isShown = entry.status !== 'deleted' && !diff?.isBinary
  const text = useFileText(isShown ? entry.path : undefined, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, entry.path)
  if (!isShown) return <p className="px-4 pb-4 text-sm text-muted-foreground">{entry.status === 'deleted' ? 'Deleted by this branch.' : 'Binary file.'}</p>
  return (
    <section ref={cardRef} aria-label={`Changes of ${entry.path}`} className="px-4 pb-4">
      {text === undefined ? null : (
        <CommentableCode
          review={review}
          file={entry.path}
          text={text}
          hunks={diff?.hunks ?? []}
          range={changedRange(diff)}
          act={act}
          extensions={navigation?.extensionsFor(entry.path)}
          onView={onView}
          className="max-h-[60vh]"
        />
      )}
    </section>
  )
}

/** One file, folded to its path, status and line counts until opened. Scrolled to when focused, again on each new `revealSignal`. */
const FileRow = ({ entry, open, onToggle, focused, revealSignal, ...shared }: Shared & { entry: Entry; open: boolean; onToggle: () => void; focused: boolean; revealSignal?: number }) => {
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focused && row.current) return scrollIntoViewSteady(row.current)
  }, [focused, revealSignal])

  return (
    <li ref={row} aria-current={focused || undefined} className={cn('scroll-mt-10 rounded-xl border bg-card', focused && 'outline-2 outline-offset-2 outline-primary')}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm hover:bg-muted/50"
        onClick={onToggle}
      >
        <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 truncate font-mono text-xs">{entry.path}</span>
        {entry.status === 'modified' ? null : <Badge variant="outline">{entry.status}</Badge>}
        {entry.isNonCritical ? null : (
          <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">
            not covered
          </Badge>
        )}
        <span className="ml-auto shrink-0 font-mono text-xs tabular-nums">
          <span className="text-emerald-700 dark:text-emerald-400">{`+${entry.added}`}</span> <span className="text-red-700 dark:text-red-400">{`-${entry.deleted}`}</span>
        </span>
      </button>
      {open ? <FileChanges entry={entry} {...shared} /> : null}
    </li>
  )
}

/**
 * The changed files no review point shows, test files left out, at the end of the review: folded, each opened on its changes.
 * `openFile` opens that file and scrolls to it, again on each new `revealSignal`. A file the agent did not list as non-critical is marked not covered.
 * Draws nothing when every changed file is in the review.
 */
export const OtherFiles = ({ openFile, revealSignal, ...shared }: Shared & { openFile?: string; revealSignal?: number }) => {
  const entries = otherFiles(shared.review, shared.files)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    if (openFile) setOpen(current => new Set(current).add(openFile))
  }, [openFile, revealSignal])

  if (!entries.length) return null
  const toggle = (path: string) =>
    setOpen(current => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })

  return (
    <section aria-label="Other changed files" className="grid gap-4">
      <header className="grid gap-2">
        <h2 className="text-2xl font-bold tracking-tight">Other changed files</h2>
        <p className="max-w-[65ch] text-base leading-relaxed text-muted-foreground">No review point shows these files. Open one if you are curious.</p>
      </header>
      <ul className="grid gap-2">
        {entries.map(entry => (
          <FileRow
            key={entry.path}
            entry={entry}
            open={open.has(entry.path)}
            onToggle={() => toggle(entry.path)}
            focused={openFile === entry.path}
            revealSignal={revealSignal}
            {...shared}
          />
        ))}
      </ul>
    </section>
  )
}
