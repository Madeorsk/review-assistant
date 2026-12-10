import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/lib/finale'
import { cn } from '@/lib/utils'
import markSvg from '../../../../brand/code-eye.svg?raw'
import loaderSvg from '../../../../brand/loader-scan-blink.svg?raw'
import approveSvg from '../../../../brand/approve.svg?raw'
import checkSvg from '../../../../brand/code-eye-check.svg?raw'

const inheritColor = (svg: string) => svg.replace(/ color="[^"]*"/, '')

const MARK = inheritColor(markSvg)
const LOADER = inheritColor(loaderSvg)
const APPROVE = inheritColor(approveSvg)
const CHECK = inheritColor(checkSvg)

/** The code eye mark, drawn in the current text color and sized by `className`. Decorative. */
export const BrandMark = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('inline-block shrink-0 [&>svg]:block [&>svg]:size-full', className)} dangerouslySetInnerHTML={{ __html: MARK }} />
)

/**
 * The code eye looking around and blinking, drawn in the current text color and sized by `className`. Decorative: pair it with a text status.
 * Holds the resting mark under reduced motion.
 */
export const BrandLoader = ({ className }: { className?: string }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const svg = ref.current?.querySelector('svg')
    if (!svg) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => (reduce.matches ? svg.pauseAnimations() : svg.unpauseAnimations())
    sync()
    reduce.addEventListener('change', sync)
    return () => reduce.removeEventListener('change', sync)
  }, [])
  return <span ref={ref} aria-hidden className={cn('inline-block shrink-0 [&>svg]:block [&>svg]:size-full', className)} dangerouslySetInnerHTML={{ __html: LOADER }} />
}

/**
 * The code eye approving a finished review, drawn in the current text color and sized by `className`. Decorative.
 * With `play`, it blinks once and its pupil turns into a check as it mounts; otherwise, and under reduced motion, it shows the check at once.
 */
export const BrandApprove = ({ play, className }: { play: boolean; className?: string }) => {
  const ref = useRef<HTMLSpanElement>(null)
  const [animates] = useState(() => play && !prefersReducedMotion())
  useEffect(() => {
    ref.current?.querySelector('svg')?.setCurrentTime?.(0)
  }, [])
  return <span ref={ref} aria-hidden className={cn('inline-block shrink-0 [&>svg]:block [&>svg]:size-full', className)} dangerouslySetInnerHTML={{ __html: animates ? APPROVE : CHECK }} />
}
