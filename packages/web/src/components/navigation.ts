import { findReferencesKeymap, hoverTooltips, jumpToDefinition, jumpToDefinitionKeymap, LSPClient, Workspace, type Transport, type WorkspaceFile } from '@codemirror/lsp-client'
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { isLineHidden } from './code-extensions.ts'

const SCRIPT = /\.(m|c)?(j|t)sx?$/

/** LSP language id of a file, `undefined` for files no language server handles. */
export const languageIdOf = (file: string) => {
  const match = SCRIPT.exec(file)
  if (!match) return undefined
  return match[2] === 't' ? (file.endsWith('x') ? 'typescriptreact' : 'typescript') : file.endsWith('x') ? 'javascriptreact' : 'javascript'
}

type Registered = { file: string; flash: () => void }

type Options = {
  /** Absolute path of the repo root. */
  root: string
  transport: Transport
  /** Shows `file` whole in a peek card. Its view is passed to `register` once mounted. */
  openPeek: (file: string) => void
}

const setLink = StateEffect.define<{ from: number; to: number } | null>()
const linkMark = Decoration.mark({ class: 'cm-definition-link' })
const linkField = StateField.define({
  create: () => Decoration.none,
  update: (decorations, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setLink)) return effect.value ? Decoration.set([linkMark.range(effect.value.from, effect.value.to)]) : Decoration.none
    }
    return decorations
  },
  provide: field => EditorView.decorations.from(field),
})

const navigationTheme = EditorView.baseTheme({
  '.cm-definition-link, .cm-definition-link *': { cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '3px' },
  '.cm-tooltip.cm-tooltip-hover': {
    backgroundColor: 'inherit !important',
    color: 'inherit',
    border: '1px solid rgba(127, 127, 127, 0.35) !important',
    borderRadius: '8px',
    boxShadow: '0 10px 30px rgba(0,0,0,.35)',
    maxWidth: '640px',
    maxHeight: '320px',
    overflow: 'auto',
    padding: '6px 10px',
  },
  '.cm-tooltip pre, .cm-tooltip code': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', whiteSpace: 'pre-wrap', margin: '0' },
})

/**
 * Code navigation through a language server, across every code view of the page.
 * Each view showing a file gets `extensionsFor(file)` and registers itself with `register`.
 * A definition or reference landing on a hidden line goes to the view showing that line, or opens a peek card.
 */
export const createNavigation = ({ root, transport, openPeek }: Options) => {
  const uriOf = (file: string) => `file://${root}/${file}`
  const fileOf = (uri: string) => uri.slice(`file://${root}/`.length)
  const registered = new Map<EditorView, Registered>()
  const waitingPeeks = new Map<string, ((view: EditorView) => void)[]>()

  /** Moves the cursor of a view showing `line` of `file` there, scrolls to it and flashes its card; else opens a peek card. */
  const show = async (file: string, line: number) => {
    const shown = [...registered].find(([view, entry]) => entry.file === file && line <= view.state.doc.lines && !isLineHidden(view.state, line))
    const [view, entry] = shown ?? []
    if (view && entry) {
      view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, scrollIntoView: true })
      entry.flash()
      return view
    }
    const peek = await peekView(file)
    peek.dispatch({ selection: { anchor: peek.state.doc.line(Math.min(line, peek.state.doc.lines)).from }, scrollIntoView: true })
    return peek
  }

  const peekView = (file: string) =>
    new Promise<EditorView>(resolve => {
      waitingPeeks.set(file, [...(waitingPeeks.get(file) ?? []), resolve])
      openPeek(file)
    })

  class ReviewWorkspace extends Workspace {
    files: (WorkspaceFile & { views: EditorView[] })[] = []
    syncFiles() {
      return []
    }
    openFile(uri: string, languageId: string, view: EditorView) {
      const known = this.files.find(file => file.uri === uri)
      if (known) return void known.views.push(view)
      const file = {
        uri,
        languageId,
        version: 0,
        doc: view.state.doc,
        views: [view],
        getView: (main?: EditorView) => (main && file.views.includes(main) ? main : (file.views[0] ?? null)),
      }
      this.files.push(file)
      if (this.client.connected) this.client.didOpen(file)
    }
    closeFile(uri: string, view: EditorView) {
      const file = this.files.find(candidate => candidate.uri === uri)
      if (!file) return
      file.views = file.views.filter(candidate => candidate !== view)
      if (file.views.length) return
      this.files = this.files.filter(candidate => candidate !== file)
      if (this.client.connected) this.client.didClose(uri)
    }
    async displayFile(uri: string) {
      const file = fileOf(uri)
      return [...registered].find(([, entry]) => entry.file === file)?.[0] ?? peekView(file)
    }
  }

  const client = new LSPClient({ rootUri: `file://${root}`, workspace: created => new ReviewWorkspace(created), timeout: 10000 })
  client.connect(transport)

  /** Sends a selection that lands on a hidden line, other than one the user made, to `show`. */
  const landing = (file: string) =>
    EditorView.updateListener.of((update: ViewUpdate) => {
      if (!update.selectionSet || update.transactions.some(transaction => transaction.isUserEvent('select') && !transaction.isUserEvent('select.definition'))) return
      const line = update.state.doc.lineAt(update.state.selection.main.head).number
      if (isLineHidden(update.state, line)) void show(file, line)
      else if (update.transactions.some(transaction => transaction.isUserEvent('select.definition'))) registered.get(update.view)?.flash()
    })

  const definitionClick = EditorView.domEventHandlers({
    mousedown: (event, view) => {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos == null) return false
      event.preventDefault()
      view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' })
      jumpToDefinition(view)
      return true
    },
  })

  /** Whether the language server finds a definition for the word starting at `from`, cached per view and position. */
  const hasDefinition = (file: string, view: EditorView, from: number, cache: Map<number, Promise<boolean>>) => {
    const known = cache.get(from)
    if (known) return known
    const line = view.state.doc.lineAt(from)
    client.sync()
    const found = client
      .request<unknown, unknown>('textDocument/definition', { textDocument: { uri: uriOf(file) }, position: { line: line.number - 1, character: from - line.from } })
      .then(
        result => (Array.isArray(result) ? result.length > 0 : !!result),
        () => false,
      )
    cache.set(from, found)
    return found
  }

  /** While Ctrl or Cmd is held, underlines the word under the pointer when it has a definition. */
  const definitionLinks = (file: string) =>
    ViewPlugin.define(
      view => {
        let word: { from: number; to: number } | null = null
        let mouse: { x: number; y: number } | null = null
        const cache = new Map<number, Promise<boolean>>()
        const clear = () => {
          if (!word) return
          word = null
          view.dispatch({ effects: setLink.of(null) })
        }
        const check = async (coords: { x: number; y: number }) => {
          const pos = view.posAtCoords(coords)
          const next = pos == null ? null : view.state.wordAt(pos)
          if (!next) return clear()
          if (word?.from === next.from) return
          clear()
          word = next
          if ((await hasDefinition(file, view, next.from, cache)) && word === next) view.dispatch({ effects: setLink.of(next) })
        }
        const onKey = (event: KeyboardEvent) => {
          if (event.key !== 'Control' && event.key !== 'Meta') return
          if (event.type === 'keyup') clear()
          else if (mouse) void check(mouse)
        }
        const onMove = (event: MouseEvent) => {
          mouse = { x: event.clientX, y: event.clientY }
          if (event.ctrlKey || event.metaKey) void check(mouse)
          else clear()
        }
        const onLeave = () => {
          mouse = null
          clear()
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('keyup', onKey)
        window.addEventListener('blur', clear)
        view.dom.addEventListener('mousemove', onMove)
        view.dom.addEventListener('mouseleave', onLeave)
        return {
          destroy: () => {
            window.removeEventListener('keydown', onKey)
            window.removeEventListener('keyup', onKey)
            window.removeEventListener('blur', clear)
            view.dom.removeEventListener('mousemove', onMove)
            view.dom.removeEventListener('mouseleave', onLeave)
          },
        }
      },
    )

  const extensions = new Map<string, Extension>()

  return {
    /** Navigation extensions for a view of `file`, the same value for every call with that file. Nothing for files no language server handles. */
    extensionsFor: (file: string) => {
      const languageId = languageIdOf(file)
      if (!languageId) return []
      let extension = extensions.get(file)
      if (!extension) {
        extension = [
          client.plugin(uriOf(file), languageId),
          hoverTooltips(),
          keymap.of([...jumpToDefinitionKeymap, ...findReferencesKeymap]),
          definitionClick,
          linkField,
          definitionLinks(file),
          landing(file),
          navigationTheme,
        ]
        extensions.set(file, extension)
      }
      return extension
    },
    /** Tracks a view showing `file`; `flash` draws attention to its card. A peek card's view also settles a waiting `show`. Returns the unregister function. */
    register: (view: EditorView, file: string, flash: () => void) => {
      registered.set(view, { file, flash })
      const waiting = waitingPeeks.get(file)
      if (waiting) {
        waitingPeeks.delete(file)
        for (const resolve of waiting) resolve(view)
      }
      return () => void registered.delete(view)
    },
    show,
    close: () => client.disconnect(),
  }
}

export type Navigation = ReturnType<typeof createNavigation>

/** A transport over the server's `/lsp` WebSocket. Rejects when the socket does not open, e.g. without a language server. */
export const connectLanguageServer = (url: string) =>
  new Promise<Transport>((resolve, reject) => {
    let handlers: ((message: string) => void)[] = []
    const socket = new WebSocket(url)
    socket.onmessage = event => {
      for (const handler of handlers) handler(String(event.data))
    }
    socket.onerror = () => reject(new Error('Language server unavailable'))
    socket.onopen = () =>
      resolve({
        send: message => socket.send(message),
        subscribe: handler => void handlers.push(handler),
        unsubscribe: handler => {
          handlers = handlers.filter(candidate => candidate !== handler)
        },
      })
  })
