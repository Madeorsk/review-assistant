import type { IncomingMessage } from 'node:http'

/** True when the `Host` header names 127.0.0.1 or localhost on the port the request came in on. */
export const isLocalHost = (request: IncomingMessage) => {
  const port = request.socket.localPort
  return request.headers.host === `127.0.0.1:${port}` || request.headers.host === `localhost:${port}`
}
