import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Diagram, sanitizeSvg } from './Diagram.tsx'

const SVG = [
  '<svg viewBox="0 0 100 40" onload="alert(1)">',
  '<script>alert(2)</script>',
  '<g id="page"><rect width="30" height="20" stroke="currentColor"/><text>Page</text></g>',
  '<path id="call" d="M30 10 L70 10" stroke="currentColor"/>',
  '<g id="server"><rect x="70" width="30" height="20"/></g>',
  '<foreignObject><div>html</div></foreignObject>',
  '<a href="javascript:alert(3)"><text>link</text></a>',
  '</svg>',
].join('')

describe('Diagram', () => {
  it('strips scripts, event attributes, foreign content and links, keeping ids', () => {
    const clean = sanitizeSvg(SVG)
    expect(clean).not.toMatch(/script|onload|foreignObject|javascript:|href/)
    expect(clean).toContain('id="page"')
    expect(clean).toContain('id="call"')
  })

  it('highlights the nodes and animates the edges of the active step, inside this diagram only', () => {
    const { rerender } = render(
      <>
        <Diagram svg={SVG} nodes={['server']} edges={['call']} />
        <Diagram svg={SVG} />
      </>,
    )
    const [first, second] = screen.getAllByRole('figure', { name: 'Diagram' })
    expect(first.querySelector('#server')).toHaveAttribute('data-active')
    expect(first.querySelector('#page')).not.toHaveAttribute('data-active')
    expect(first.querySelector('#call')).toHaveAttribute('data-flow')
    expect(second.querySelector('[data-active], [data-flow]')).toBeNull()

    rerender(
      <>
        <Diagram svg={SVG} nodes={['page']} />
        <Diagram svg={SVG} />
      </>,
    )
    expect(first.querySelector('#page')).toHaveAttribute('data-active')
    expect(first.querySelector('#server')).not.toHaveAttribute('data-active')
    expect(first.querySelector('#call')).not.toHaveAttribute('data-flow')
  })
})
