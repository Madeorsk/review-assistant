import { progress, type Review } from '@review-assistant/core'
import { useEffect, useRef, useState } from 'react'

/** Delay between the last check and the scan line, while the progress bars shine. */
const SCAN_AT_MS = 600
/** Time the scan line takes to cross the screen. */
const SCAN_MS = 1100
/** Height of the band trailing the scan line, in pixels. */
const SCAN_BAND = 120

/** Whether the viewer asks for reduced motion. */
export const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Whether every point is reviewed and every test judged. `undefined` without a review. */
const isReviewDone = (review: Review | undefined) => {
  if (!review) return undefined
  const { points, tests } = progress(review)
  return points.total > 0 && points.done === points.total && tests.done === tests.total
}

/** Replays the CSS animation `className` on `element`, removing the class once it ends. */
const replay = (element: Element, className: string) => {
  element.classList.remove(className)
  void (element as HTMLElement).offsetWidth
  element.classList.add(className)
  element.addEventListener('animationend', () => element.classList.remove(className), { once: true })
}

/**
 * Sweeps a scan line down the screen, flashing each `[data-scan]` element on screen as the line crosses it.
 * Returns the function stopping it. Does nothing where the browser cannot animate elements.
 */
export const sweepScan = () => {
  const line = document.createElement('div')
  if (typeof line.animate !== 'function') return () => undefined
  line.className = 'review-scan'
  line.setAttribute('aria-hidden', 'true')
  document.body.append(line)
  const height = window.innerHeight
  const travel = height + SCAN_BAND
  const animation = line.animate([{ transform: `translateY(-${SCAN_BAND}px)` }, { transform: `translateY(${height}px)` }], { duration: SCAN_MS, easing: 'linear' })
  animation.finished.then(
    () => line.remove(),
    () => line.remove(),
  )
  const timers = [...document.querySelectorAll('[data-scan]')].flatMap(element => {
    const { top, bottom } = element.getBoundingClientRect()
    if (bottom < 0 || top > height) return []
    return [setTimeout(() => replay(element, 'scan-flash'), (SCAN_MS * ((top + bottom) / 2 + SCAN_BAND)) / travel)]
  })
  return () => {
    animation.cancel()
    timers.forEach(clearTimeout)
  }
}

/**
 * The finale of a review: `isDone` once every point is reviewed and every test judged.
 * `celebrates` when that happens while the page is open, not for a review already done when it loads; it stays on until the review is undone.
 * While celebrating, `stage` is `shining` (the progress bars shine), then `scanning`, then `done`; straight `done` under reduced motion.
 */
export const useFinale = (review: Review | undefined) => {
  const isDone = isReviewDone(review)
  const known = useRef<boolean>(undefined)
  const [celebrates, setCelebrates] = useState(false)
  const [stage, setStage] = useState<'shining' | 'scanning' | 'done'>('done')

  useEffect(() => {
    if (isDone === undefined) return
    if (isDone && known.current === false) setCelebrates(true)
    if (!isDone) setCelebrates(false)
    known.current = isDone
  }, [isDone])

  useEffect(() => {
    if (!celebrates || prefersReducedMotion()) return setStage('done')
    setStage('shining')
    const stops = [() => clearTimeout(done), () => clearTimeout(scan)]
    const scan = setTimeout(() => {
      setStage('scanning')
      stops.push(sweepScan())
    }, SCAN_AT_MS)
    const done = setTimeout(() => setStage('done'), SCAN_AT_MS + SCAN_MS)
    return () => stops.forEach(stop => stop())
  }, [celebrates])

  return { isDone: !!isDone, celebrates, stage }
}
