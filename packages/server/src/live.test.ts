import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createGitRepo } from '@review-assistant/core/testing'
import { createLiveUpdates } from './live.ts'
import { createNodeService } from './services.ts'

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

describe('live updates', () => {
  it('drops a client that stops answering pings', async () => {
    const repo = createGitRepo()
    repo.commit({ 'a.ts': 'one\n' })
    const live = createLiveUpdates(createNodeService(repo.dir), { pingMs: 50 })
    const server = createServer()
    server.on('upgrade', live.upgrade)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    closers.push(() => server.close(), live.close)

    const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/live`, { autoPong: false })
    const closed = new Promise(resolve => socket.once('close', resolve))
    await closed
    expect(socket.readyState).toBe(WebSocket.CLOSED)
  }, 5000)
})
