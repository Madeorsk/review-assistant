import { useEffect, useState } from 'react'
import { bundledLanguages, createHighlighter, createJavaScriptRegexEngine, type BundledLanguage, type ThemedToken } from 'shiki'

/** Shiki language id for a file path, from its extension or name; `text` when unknown. */
export const languageOf = (path: string) => {
  const name = path.split('/').pop() ?? ''
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : name.toLowerCase()
  return extension in bundledLanguages ? (extension as BundledLanguage) : 'text'
}

let highlighter: ReturnType<typeof createHighlighter> | undefined

/** Tokens of `source` per line, in `language`, with light and dark themes. Languages load on first use. */
export const highlight = async (source: string, language: BundledLanguage | 'text') => {
  const instance = await (highlighter ??= createHighlighter({ themes: ['github-light', 'github-dark'], langs: [], engine: createJavaScriptRegexEngine() }))
  if (language !== 'text') await instance.loadLanguage(language)
  return instance.codeToTokens(source, { lang: language, themes: { light: 'github-light', dark: 'github-dark' } }).tokens
}

/**
 * Highlights `lines` as one block of `path`'s language.
 * Gives one token list per line; `undefined` until ready or when highlighting fails.
 * Each token's `htmlStyle` holds the light color and a `--shiki-dark` variable.
 */
export const useHighlightedLines = (path: string, lines: readonly string[]) => {
  const [tokens, setTokens] = useState<ThemedToken[][]>()
  const source = lines.join('\n')
  useEffect(() => {
    let isCurrent = true
    setTokens(undefined)
    highlight(source, languageOf(path))
      .then(result => isCurrent && setTokens(result))
      .catch(() => undefined)
    return () => {
      isCurrent = false
    }
  }, [path, source])
  return tokens
}
