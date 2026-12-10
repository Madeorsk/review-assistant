import type { Review } from '@review-assistant/core'
import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/lib/finale'
import { cn } from '@/lib/utils'
import { BrandApprove } from './Brand.tsx'

/** Delay before the numbers count up, once the eye has turned into a check. */
const COUNT_AT_MS = 900
const COUNT_MS = 700

/** `value`, counted up from 0 after a delay when `animate` is set and the viewer allows motion. */
const CountUp = ({ value, animate }: { value: number; animate: boolean }) => {
  const [shown, setShown] = useState(() => (animate && !prefersReducedMotion() ? 0 : value))
  useEffect(() => {
    if (shown === value) return
    let frame = 0
    let start: number | undefined
    const step = (now: number) => {
      start ??= now + COUNT_AT_MS
      const progress = Math.min(1, Math.max(0, (now - start) / COUNT_MS))
      setShown(Math.round(value * (1 - (1 - progress) ** 3)))
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <>{shown}</>
}

/**
 * The card closing a finished review: the eye turned into a check, and what the review went through.
 * With `celebrate`, it scrolls into view as it mounts, the eye blinks into its check and the numbers count up.
 */
export const ReviewDone = ({ review, celebrate }: { review: Review; celebrate: boolean }) => {
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    if (celebrate) card.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'instant' : 'smooth' })
  }, [])
  const stats = [
    [review.points.length, 'points reviewed'],
    [review.tests.length, 'tests judged'],
    [review.threads.filter(thread => thread.status === 'solved').length, 'threads solved'],
  ] as const
  return (
    <section
      ref={card}
      aria-label="Review done"
      className={cn(
        'flex scroll-mt-10 flex-wrap items-center gap-x-6 gap-y-4 rounded-xl border border-primary bg-card bg-[linear-gradient(135deg,color-mix(in_oklch,var(--primary)_12%,transparent),transparent_70%)] p-5',
        celebrate && 'review-done-in',
      )}
    >
      <BrandApprove play={celebrate} className="size-16 text-primary" />
      <div className="grid min-w-56 flex-1 gap-1">
        <h2 className="text-xl font-bold tracking-tight">Review done</h2>
        <p className="text-muted-foreground">{`You went through every change of ${review.branch}.`}</p>
        <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
          {stats.map(([value, label]) => (
            <div key={label} className="grid">
              <dt className="order-2 text-xs text-muted-foreground">{label}</dt>
              <dd className="order-1 text-xl font-semibold tabular-nums">
                <CountUp value={value} animate={celebrate} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
