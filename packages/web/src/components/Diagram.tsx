import DOMPurify from 'dompurify'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  /** SVG text written by the agent; scripts, event attributes and foreign content are stripped. */
  svg: string
  /** Ids of the nodes to highlight. */
  nodes?: readonly string[]
  /** Ids of the edges to animate, as data flowing along them. */
  edges?: readonly string[]
  className?: string
}

const NONE: readonly string[] = []

/** Sanitized SVG, keeping ids, so it cannot run code or load anything. */
export const sanitizeSvg = (svg: string) =>
  DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['foreignObject', 'use', 'image'], FORBID_ATTR: ['href', 'xlink:href'] })

const byId = (root: Element, id: string) => root.querySelector(`[id="${CSS.escape(id)}"]`)

/**
 * A diagram of a review point, drawn in the text color so it follows the theme.
 * `nodes` get highlighted and `edges` animated, both found by id inside this diagram only.
 */
export const Diagram = ({ svg, nodes = NONE, edges = NONE, className }: Props) => {
  const box = useRef<HTMLDivElement>(null)
  const html = useMemo(() => sanitizeSvg(svg), [svg])

  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    for (const element of root.querySelectorAll('[data-active], [data-flow]')) {
      element.removeAttribute('data-active')
      element.removeAttribute('data-flow')
    }
    for (const id of nodes) byId(root, id)?.setAttribute('data-active', '')
    for (const id of edges) byId(root, id)?.setAttribute('data-flow', '')
  }, [html, nodes.join('|'), edges.join('|')])

  return (
    <figure
      ref={box}
      aria-label="Diagram"
      className={cn(
        'diagram rounded-xl border bg-card p-3 text-foreground [&_svg]:h-auto [&_svg]:w-full [&_svg]:max-h-[60vh]',
        nodes.length || edges.length ? 'diagram-stepping' : undefined,
        className,
      )}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
