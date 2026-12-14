/**
 * Stand-in for the browser's `WebSocket`, installed globally by the test setup.
 * Tests drive the sockets the code opens: `open()`, `push(message)` as JSON, and `drop()` as a lost connection.
 */
export class FakeSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  /** Every socket opened since the test started, oldest first. */
  static opened: FakeSocket[] = []

  readyState = FakeSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null

  constructor(readonly url: string | URL) {
    FakeSocket.opened.push(this)
  }

  open() {
    this.readyState = FakeSocket.OPEN
    this.onopen?.()
  }

  push(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }

  drop() {
    this.readyState = FakeSocket.CLOSED
    this.onclose?.()
  }

  send() {}

  close() {
    this.readyState = FakeSocket.CLOSED
  }
}

/** The socket opened last. */
export const lastSocket = () => {
  const socket = FakeSocket.opened.at(-1)
  if (!socket) throw new Error('No socket opened')
  return socket
}
