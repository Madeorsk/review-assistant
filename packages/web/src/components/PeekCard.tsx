import type { DiffFile, Review } from '@review-assistant/core'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
  onClose: () => void
  /** Runs a server action, then reloads the review. */
  act: (action: () => Promise<unknown>) => void
}

/** A whole file at HEAD opened by a definition outside the shown code, with its git changes and threads. Closable. */
export const PeekCard = ({ review, file, files, navigation, openInEditor, onClose, act }: Props) => {
  const text = useFileText(file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, file)

  return (
    <section ref={cardRef} aria-label={`Peek of ${file}`} className="grid gap-2 rounded-xl border border-primary/40 bg-card p-3">
      <header className="flex items-center gap-2 text-sm">
        <span className="rounded-full border px-2 text-xs text-muted-foreground">definition</span>
        <span className="font-mono text-xs">{file}</span>
        <div className="ml-auto flex items-center gap-1">
          {openInEditor ? <OpenInEditor file={file} line={1} /> : null}
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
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
