import type { DiffFile, Review } from '@review-assistant/core'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useFileText } from '../api.ts'
import { CommentableCode } from './CommentableCode.tsx'
import type { Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { useNavigableCard } from './useNavigation.ts'

type Props = {
  review: Review
  file: string
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  openInEditor: boolean
  /** Shows a Close button when set. */
  onClose?: () => void
  /** Runs a server action, then reloads the review. */
  act: (action: () => Promise<unknown>) => void
}

/** A whole file at HEAD with its git changes and threads, its height capped. */
export const FileCard = ({ review, file, files, navigation, openInEditor, onClose, act, label = file, badge }: Props & { label?: string; badge?: string }) => {
  const text = useFileText(file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, file)

  return (
    <section ref={cardRef} aria-label={label} className={cn('grid gap-2 rounded-xl border bg-card p-3', onClose && 'border-primary/40')}>
      <header className="flex items-center gap-2 text-sm">
        {badge ? <span className="rounded-full border px-2 text-xs text-muted-foreground">{badge}</span> : null}
        <span className="font-mono text-xs">{file}</span>
        <div className="ml-auto flex items-center gap-1">
          {openInEditor ? <OpenInEditor file={file} line={1} /> : null}
          {onClose ? (
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}>
              <X />
            </Button>
          ) : null}
        </div>
      </header>
      {text === undefined ? null : (
        <CommentableCode
          review={review}
          file={file}
          text={text}
          hunks={files.find(candidate => candidate.path === file)?.hunks ?? []}
          act={act}
          extensions={navigation?.extensionsFor(file)}
          onView={onView}
          className="max-h-[60vh]"
        />
      )}
    </section>
  )
}

/** A whole file opened by a definition outside the shown code. Closable. */
export const PeekCard = (props: Props & { onClose: () => void }) => <FileCard {...props} label={`Peek of ${props.file}`} badge="definition" />
