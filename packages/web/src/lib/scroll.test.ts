import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdCurrentInView } from './scroll.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** A 600px tall scroller with an item 100px tall, its top moved at will, and the layout change the browser would report. */
const setup = () => {
  let resized = () => undefined as void
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  const scroller = document.createElement('div')
  scroller.innerHTML = '<div><article aria-current="true"><section aria-current="true"></section></article><section></section></div>'
  Object.defineProperty(scroller, 'scrollTop', { value: 0, writable: true })
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect
  const [, item, other] = scroller.querySelectorAll('article, section')
  let top = 200
  for (const element of [item, other]) element.getBoundingClientRect = () => ({ top: element === item ? top : 900, height: 100 }) as DOMRect
  const stop = holdCurrentInView(scroller)!
  return { scroller, item, other, stop, moveTo: (next: number) => (top = next), resize: () => resized() }
}

describe('holdCurrentInView', () => {
  it('scrolls by how far a layout change moved the innermost current element', () => {
    const { scroller, moveTo, resize } = setup()
    moveTo(350)
    resize()
    expect(scroller.scrollTop).toBe(150)
  })

  it('keeps the place a scroll gave it', () => {
    const { scroller, moveTo, resize } = setup()
    moveTo(50)
    scroller.dispatchEvent(new Event('scroll'))
    moveTo(80)
    resize()
    expect(scroller.scrollTop).toBe(30)
  })

  it('leaves the scroll alone while the current element is off screen, or once it changed', () => {
    const { scroller, item, other, moveTo, resize } = setup()
    moveTo(700)
    scroller.dispatchEvent(new Event('scroll'))
    moveTo(900)
    resize()
    expect(scroller.scrollTop).toBe(0)

    moveTo(200)
    scroller.dispatchEvent(new Event('scroll'))
    item.removeAttribute('aria-current')
    other.setAttribute('aria-current', 'true')
    moveTo(400)
    resize()
    expect(scroller.scrollTop).toBe(0)
  })
})
