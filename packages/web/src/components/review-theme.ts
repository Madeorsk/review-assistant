import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

const color = (name: string) => `var(--code-${name})`

const editor = EditorView.theme({
  '&': { backgroundColor: color('bg'), color: color('fg') },
  '.cm-content': { caretColor: color('fg') },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: color('fg') },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: color('selection') },
  '.cm-gutters': { backgroundColor: color('bg'), color: color('gutter'), border: 'none' },
  '.cm-activeLine': { backgroundColor: color('active-line') },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: color('fg') },
  '.cm-tooltip': { backgroundColor: color('bg'), color: color('fg'), border: `1px solid ${color('gutter')}` },
})

const highlight = HighlightStyle.define([
  { tag: [t.comment, t.docComment], color: color('comment'), fontStyle: 'italic' },
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: color('keyword') },
  { tag: [t.string, t.special(t.string), t.character], color: color('string') },
  { tag: [t.regexp, t.escape], color: color('regexp') },
  { tag: [t.number, t.bool, t.null, t.atom, t.self], color: color('constant') },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], color: color('function') },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: color('type') },
  { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: color('definition') },
  { tag: [t.propertyName, t.attributeName], color: color('property') },
  { tag: [t.tagName, t.angleBracket], color: color('keyword') },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: color('punctuation') },
  { tag: t.inserted, color: color('inserted') },
  { tag: t.deleted, color: color('deleted') },
  { tag: [t.meta, t.heading], color: color('comment'), fontWeight: 'bold' },
  { tag: t.invalid, color: color('fg'), textDecoration: 'underline wavy' },
])

/**
 * The app's own code theme. Its colors are the `--code-*` CSS variables, so it follows the light or dark scheme of the page.
 * Syntax colors stay clear of green, red and yellow, kept for added lines, removed lines and walkthrough steps, and for the lines of a diff.
 */
export const reviewTheme = [editor, syntaxHighlighting(highlight)]
