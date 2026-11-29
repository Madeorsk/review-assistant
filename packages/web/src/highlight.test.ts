import { describe, expect, it } from 'vitest'
import { highlight, languageOf } from './highlight.ts'

describe('highlight', () => {
  it('picks the language from the file extension, text when unknown', () => {
    expect(languageOf('src/a.ts')).toBe('ts')
    expect(languageOf('styles/app.CSS')).toBe('css')
    expect(languageOf('LICENSE')).toBe('text')
    expect(languageOf('data.unknownext')).toBe('text')
  })

  it('gives one token list per line with light and dark colors', async () => {
    const tokens = await highlight('const a = 1\nlet b = 2', 'ts')
    expect(tokens).toHaveLength(2)
    expect(tokens[0].map(token => token.content).join('')).toBe('const a = 1')
    expect(tokens[0][0].htmlStyle).toHaveProperty('--shiki-dark')
  })

  it('leaves unknown languages as plain text', async () => {
    const tokens = await highlight('anything', 'text')
    expect(tokens[0].map(token => token.content).join('')).toBe('anything')
  })
})
