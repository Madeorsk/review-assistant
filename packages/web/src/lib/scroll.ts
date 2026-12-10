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

/**
 * Keeps the innermost `[aria-current]` element of `scroller` at its place on screen whenever the scrolled content changes size,
 * as the browser's scroll anchoring does, but on the element in focus. Only while that element shows; a scroll moves the place it keeps.
 * Works as a React ref callback on the scrolling element: returns the function stopping it. Does nothing without `ResizeObserver`.
 */
export const holdCurrentInView = (scroller: HTMLElement | null) => {
  if (!scroller || typeof ResizeObserver === 'undefined') return
  const current = () => [...scroller.querySelectorAll('[aria-current]')].at(-1)
  let held: { element: Element; top: number } | undefined
  const note = () => {
    const element = current()
    held = element && { element, top: element.getBoundingClientRect().top }
  }
  const hold = () => {
    const element = current()
    if (held && element === held.element) {
      const view = scroller.getBoundingClientRect()
      const { top, height } = element.getBoundingClientRect()
      const wasShown = held.top < view.bottom && held.top + height > view.top
      if (wasShown && top !== held.top) scroller.scrollTop += top - held.top
    }
    note()
  }
  const observer = new ResizeObserver(hold)
  for (const child of scroller.children) observer.observe(child)
  scroller.addEventListener('scroll', note, { passive: true })
  note()
  return () => {
    observer.disconnect()
    scroller.removeEventListener('scroll', note)
  }
}
