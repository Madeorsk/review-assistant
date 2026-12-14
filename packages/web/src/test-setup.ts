import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vitest'
import { FakeSocket } from './testing/fake-socket.ts'

Element.prototype.scrollIntoView ??= () => undefined
Range.prototype.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList
Range.prototype.getBoundingClientRect ??= () => new DOMRect()
window.matchMedia ??= query =>
  ({ matches: false, media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }) as unknown as MediaQueryList
SVGSVGElement.prototype.pauseAnimations ??= () => undefined
SVGSVGElement.prototype.unpauseAnimations ??= () => undefined

globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket
beforeEach(() => {
  FakeSocket.opened = []
})

afterEach(cleanup)
