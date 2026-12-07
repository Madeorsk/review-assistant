/** Time during which code views laid out after a jump can still shift the page. */
const SETTLE_MS = 600

/**
 * Scrolls `element` into view at once, then keeps it there while the content above it finishes laying out
 * (code views measure their lines only once shown), for about half a second. Returns a function cancelling the corrections.
 */
export const scrollIntoViewSteady = (element: Element, block: ScrollLogicalPosition = 'start') => {
  const until = performance.now() + SETTLE_MS
  let frame = 0
  let last = Number.NaN
  const align = () => {
    const top = element.getBoundingClientRect().top
    if (top !== last) element.scrollIntoView({ block, behavior: 'instant' })
    last = element.getBoundingClientRect().top
    if (performance.now() < until) frame = requestAnimationFrame(align)
  }
  align()
  return () => cancelAnimationFrame(frame)
}
