import type { DiffFile, LineRange } from '@review-assistant/core'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '../api.ts'
import { CodeView } from './CodeView.tsx'
import type { Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { useNavigableCard } from './useNavigation.ts'

type Props = {
  file: string
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  openInEditor: boolean
  onClose: () => void
}

/** A whole file at HEAD opened by a definition outside the shown code, with its git changes. Closable. */
export const PeekCard = ({ file, files, navigation, openInEditor, onClose }: Props) => {
  const [text, setText] = useState<string>()
  const [selection, setSelection] = useState<LineRange>()
  const { cardRef, onView } = useNavigableCard(navigation, file)

  useEffect(() => {
    let isCurrent = true
    api
      .file(file)
      .then(result => isCurrent && setText(result))
      .catch(() => isCurrent && setText(''))
    return () => {
      isCurrent = false
    }
  }, [file])

  return (
    <section ref={cardRef} aria-label={`Peek of ${file}`} className="grid gap-2 rounded-xl border border-primary/40 bg-card p-3">
      <header className="flex items-center gap-2 text-sm">
        <span className="rounded-full border px-2 text-xs text-muted-foreground">definition</span>
        <span className="font-mono text-xs">{file}</span>
        <div className="ml-auto flex items-center gap-1">
          {openInEditor ? <OpenInEditor file={file} line={selection?.start ?? 1} /> : null}
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}>
            <X />
          </Button>
        </div>
      </header>
      {text === undefined ? null : (
        <CodeView
          path={file}
          text={text}
          hunks={files.find(candidate => candidate.path === file)?.hunks ?? []}
          selection={selection}
          onSelectionChange={setSelection}
          extensions={navigation?.extensionsFor(file)}
          onView={onView}
          className="max-h-[60vh]"
        />
      )}
    </section>
  )
}
