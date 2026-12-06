import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api', () => {
  it('sends every write as JSON, with or without a body, as the server requires', async () => {
    const sent: { contentType: string | null; body: unknown }[] = []
    vi.stubGlobal('fetch', async (_input: string, init: RequestInit) => {
      sent.push({ contentType: new Headers(init.headers).get('content-type'), body: init.body })
      return new Response('{}', { status: 200 })
    })

    await api.validate('t1')
    await api.reply('t1', 'why?')

    expect(sent).toEqual([
      { contentType: 'application/json', body: '{}' },
      { contentType: 'application/json', body: '{"text":"why?"}' },
    ])
  })
})
