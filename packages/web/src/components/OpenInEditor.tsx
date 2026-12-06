import { SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '../api.ts'

/** Opens `file` at `line` in the user's editor through the server. Render it only when the server has an editor command. */
export const OpenInEditor = ({ file, line }: { file: string; line: number }) => (
  <Button type="button" variant="ghost" size="xs" onClick={() => void api.open(file, line).catch(() => undefined)}>
    <SquareArrowOutUpRight data-icon="inline-start" />
    Open in editor
  </Button>
)
