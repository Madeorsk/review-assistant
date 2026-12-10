import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'

export const DEFAULT_HOST = '127.0.0.1'

/** `host` as a URL authority host: IPv6 bracketed, a wildcard address as 127.0.0.1. */
export const urlHost = (host: string) => {
  if (host === '0.0.0.0' || host === '::') return DEFAULT_HOST
  return isIP(host) === 6 ? `[${host}]` : host
}

/**
 * True when the `Host` header names, on the port the request came in on, localhost, an IP address or `host`.
 * IP addresses pass since DNS rebinding needs a domain name; any other name must be `host`.
 */
export const isAllowedHost = (request: IncomingMessage, host: string) => {
  const header = request.headers.host ?? ''
  const colon = header.lastIndexOf(':')
  if (header.slice(colon + 1) !== String(request.socket.localPort)) return false
  const name = header.slice(0, colon).replace(/^\[(.*)\]$/, '$1')
  return name === 'localhost' || name === host || isIP(name) !== 0
}
