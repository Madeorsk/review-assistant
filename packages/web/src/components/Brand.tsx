import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import markSvg from '../../../../brand/code-eye.svg?raw'
import blinkSvg from '../../../../brand/loader-blink.svg?raw'
import scanBlinkSvg from '../../../../brand/loader-scan-blink.svg?raw'
import scanSvg from '../../../../brand/loader-scan.svg?raw'

const inheritColor = (svg: string) => svg.replace(/ color="[^"]*"/, '')

const MARK = inheritColor(markSvg)
const LOADERS = { scan: inheritColor(scanSvg), blink: inheritColor(blinkSvg), 'scan-blink': inheritColor(scanBlinkSvg) }

/** The code eye mark, drawn in the current text color and sized by `className`. Decorative. */
export const BrandMark = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('inline-block shrink-0 [&>svg]:block [&>svg]:size-full', className)} dangerouslySetInnerHTML={{ __html: MARK }} />
)

/**
 * The animated code eye, drawn in the current text color and sized by `className`. Decorative: pair it with a text status.
 * `scan` for short work, `blink` for waiting on Claude, `scan-blink` for long loads. Holds the resting mark under reduced motion.
 */
export const BrandLoader = ({ kind, className }: { kind: keyof typeof LOADERS; className?: string }) => {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const svg = ref.current?.querySelector('svg')
    if (!svg) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => (reduce.matches ? svg.pauseAnimations() : svg.unpauseAnimations())
    sync()
    reduce.addEventListener('change', sync)
    return () => reduce.removeEventListener('change', sync)
  }, [kind])
  return <span ref={ref} aria-hidden className={cn('inline-block shrink-0 [&>svg]:block [&>svg]:size-full', className)} dangerouslySetInnerHTML={{ __html: LOADERS[kind] }} />
}
