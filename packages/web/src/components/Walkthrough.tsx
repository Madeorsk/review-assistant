import type { Step } from '@review-assistant/core'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'

/** Time a step stays lit while playing. */
const STEP_MS = 3000

type Props = {
  steps: readonly Step[]
  /** Index of the active step, `null` before the walkthrough starts. */
  step: number | null
  onStep: (step: number | null) => void
}

/** Plays a point's walkthrough: previous, play or pause, next, and the active step's sentence. Playing stops on the last step. */
export const Walkthrough = ({ steps, step, onStep }: Props) => {
  const [isPlaying, setIsPlaying] = useState(false)
  const last = steps.length - 1

  useEffect(() => {
    if (!isPlaying) return
    if (step === last) return setIsPlaying(false)
    const timer = setTimeout(() => onStep(step === null ? 0 : step + 1), step === null ? 0 : STEP_MS)
    return () => clearTimeout(timer)
  }, [isPlaying, step, last])

  return (
    <section aria-label="Walkthrough" className="grid gap-2 rounded-xl border bg-card p-3 text-sm">
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon-sm" aria-label="Previous step" disabled={!step} onClick={() => onStep((step ?? 1) - 1)}>
          <ChevronLeft />
        </Button>
        <Button type="button" variant="outline" size="icon-sm" aria-label={isPlaying ? 'Pause' : 'Play'} onClick={() => setIsPlaying(playing => !playing)}>
          {isPlaying ? <Pause /> : <Play />}
        </Button>
        <Button type="button" variant="outline" size="icon-sm" aria-label="Next step" disabled={step === last} onClick={() => onStep(step === null ? 0 : step + 1)}>
          <ChevronRight />
        </Button>
        <span className="ml-2 text-xs text-muted-foreground tabular-nums">{step === null ? `${steps.length} steps` : `Step ${step + 1}/${steps.length}`}</span>
        <span className="ml-auto text-xs text-muted-foreground">
          <kbd className="rounded border px-1 font-mono">←</kbd> <kbd className="rounded border px-1 font-mono">→</kbd>
        </span>
      </div>
      <p aria-live="polite" className="min-h-10 leading-snug">
        {step === null ? <span className="text-muted-foreground">Walk through the code as it runs.</span> : steps[step].text}
      </p>
    </section>
  )
}
