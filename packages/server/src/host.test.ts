import type { IncomingMessage } from 'node:http'
import { describe, expect, it } from 'vitest'
import { isAllowedHost, urlHost } from './host.ts'

const request = (host: string | undefined) => ({ headers: { host }, socket: { localPort: 7357 } }) as unknown as IncomingMessage

describe('allowed hosts', () => {
  it.each(['localhost:7357', '127.0.0.1:7357', '10.0.0.5:7357', '[::1]:7357', 'review.lan:7357'])('accept %s with review.lan configured', host => {
    expect(isAllowedHost(request(host), 'review.lan')).toBe(true)
  })

  it.each(['evil.example:7357', 'review.lan:7357', 'localhost:1', 'localhost', '[::1]', undefined])('refuse %s with the default host', host => {
    expect(isAllowedHost(request(host), '127.0.0.1')).toBe(false)
  })
})

describe('URL host', () => {
  it('brackets IPv6, names a wildcard address 127.0.0.1 and keeps the rest', () => {
    expect(urlHost('::1')).toBe('[::1]')
    expect(urlHost('0.0.0.0')).toBe('127.0.0.1')
    expect(urlHost('::')).toBe('127.0.0.1')
    expect(urlHost('review.lan')).toBe('review.lan')
  })
})
