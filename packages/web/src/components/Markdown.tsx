import { LanguageDescription } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import { codeViewTheme } from './code-extensions.ts'
import { CODE_THEMES, useCodeSettings, type CodeThemeName } from './code-settings.ts'
import { LANGUAGES } from './CodeView.tsx'

/** PHP read from its first line, for code with no `<?php` tag: the default PHP grammar reads plain HTML until that tag. */
const PLAIN_PHP = LanguageDescription.of({ name: 'PHP', load: () => import('@codemirror/lang-php').then(({ php }) => php({ plain: true })) })

/**
 * Draws a read-only highlighted editor in place of the `<pre>` holding `code`, hidden meanwhile.
 * The language comes from the `language-*` class of `code`, else from the name of `file`. Returns the cleanup, which shows the `<pre>` back.
 */
const mountCodeBlock = (code: Element, theme: CodeThemeName, file: string | undefined) => {
  const pre = code.parentElement!
  const box = document.createElement('div')
  box.className = 'overflow-hidden rounded-lg border'
  box.setAttribute('role', 'region')
  box.setAttribute('aria-label', 'Code block')
  pre.before(box)
  pre.hidden = true
  const languageSlot = new Compartment()
  const doc = code.textContent?.replace(/\n$/, '') ?? ''
  const view = new EditorView({
    parent: box,
    state: EditorState.create({
      doc,
      extensions: [EditorView.lineWrapping, EditorState.readOnly.of(true), EditorView.editable.of(false), languageSlot.of([]), CODE_THEMES[theme], codeViewTheme],
    }),
  })
  const name = [...code.classList].find(name => name.startsWith('language-'))?.slice('language-'.length)
  const named = name
    ? LanguageDescription.matchLanguageName(LANGUAGES, name, true)
    : file
      ? LanguageDescription.matchFilename(LANGUAGES, file.split('/').pop() ?? file)
      : null
  const language = named?.name === 'PHP' && !doc.includes('<?') ? PLAIN_PHP : named
  let live = true
  language?.load().then(support => live && view.dispatch({ effects: languageSlot.reconfigure(support) }))
  return () => {
    live = false
    view.destroy()
    box.remove()
    pre.hidden = false
  }
}

/** `text` drawn like the code blocks of `Markdown`, highlighted in the language of `file`'s name. */
export const CodeSnippet = ({ text, file }: { text: string; file?: string }) => {
  const code = useRef<HTMLElement>(null)
  const settings = useCodeSettings()
  useEffect(() => mountCodeBlock(code.current!, settings.theme, file), [text, settings.theme, file])
  return (
    <div style={{ '--code-size': `${settings.size}px` } as CSSProperties}>
      <pre className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap">
        <code ref={code}>{text}</code>
      </pre>
    </div>
  )
}

/**
 * Markdown written by the agent, rendered and sanitized: no scripts, no event attributes.
 * Fenced code shows like the code views, highlighted in the language it names, else in the language of `codeFile` when given.
 */
export const Markdown = ({ source, className, codeFile }: { source: string; className?: string; codeFile?: string }) => {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(source, { async: false, gfm: true })), [source])
  const root = useRef<HTMLDivElement>(null)
  const settings = useCodeSettings()
  useEffect(() => {
    const cleanups = [...root.current!.querySelectorAll('pre > code')].map(code => mountCodeBlock(code, settings.theme, codeFile))
    return () => cleanups.forEach(cleanup => cleanup())
  }, [html, settings.theme, codeFile])
  return (
    <div
      ref={root}
      className={cn(
        'grid max-w-[70ch] gap-3 text-[15px] leading-relaxed [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-5',
        className,
      )}
      style={{ '--code-size': `${settings.size}px` } as CSSProperties}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
