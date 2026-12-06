import type { LineRange, Review } from '@review-assistant/core'
import type { Transport } from '@codemirror/lsp-client'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CodeView } from './CodeView.tsx'
import { createNavigation, languageIdOf, type Navigation } from './navigation.ts'
import { OpenInEditor } from './OpenInEditor.tsx'
import { PeekCard } from './FileCard.tsx'
import { useNavigableCard, useNavigation } from './useNavigation.ts'

const ROOT = '/repo'
const review: Review = { branch: 'feat/x', base: 'b', head: 'h', points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 1 }
const fileText = (name: string) => Array.from({ length: 12 }, (_, index) => `const ${name}${index + 1} = ${index + 1}`).join('\n')

/** A fake language server answering definition requests with `target`, one per test. */
const fakeServer = (target: { file: string; line: number }) => {
  let handlers: ((message: string) => void)[] = []
  const reply = (id: number, result: unknown) => setTimeout(() => handlers.forEach(handler => handler(JSON.stringify({ jsonrpc: '2.0', id, result }))))
  const transport: Transport = {
    send: raw => {
      const message = JSON.parse(raw)
      if (message.id === undefined) return
      if (message.method === 'initialize') return reply(message.id, { capabilities: { definitionProvider: true, referencesProvider: true, hoverProvider: true } })
      if (message.method === 'textDocument/definition') {
        const position = { line: target.line - 1, character: 0 }
        return reply(message.id, [{ uri: `file://${ROOT}/${target.file}`, range: { start: position, end: position } }])
      }
      reply(message.id, null)
    },
    subscribe: handler => void handlers.push(handler),
    unsubscribe: handler => {
      handlers = handlers.filter(other => other !== handler)
    },
  }
  return transport
}

const Chunk = ({ navigation, range, label }: { navigation: Navigation; range: LineRange; label: string }) => {
  const { cardRef, onView } = useNavigableCard(navigation, 'src/a.ts')
  return (
    <section ref={cardRef} aria-label={label}>
      <CodeView path="src/a.ts" text={fileText('a')} hunks={[]} range={range} onSelectionChange={() => undefined} extensions={navigation.extensionsFor('src/a.ts')} onView={onView} />
    </section>
  )
}

const Page = ({ target }: { target: { file: string; line: number } }) => {
  const [peeks, setPeeks] = useState<string[]>([])
  const [navigation, setNavigation] = useState<Navigation>()
  useEffect(() => {
    const created = createNavigation({ root: ROOT, transport: fakeServer(target), openPeek: file => setPeeks(open => [file, ...open]) })
    setNavigation(created)
    return () => created.close()
  }, [])
  if (!navigation) return null
  return (
    <>
      <Chunk navigation={navigation} range={{ start: 1, end: 3 }} label="Chunk 1" />
      <Chunk navigation={navigation} range={{ start: 8, end: 10 }} label="Chunk 2" />
      {peeks.map(file => (
        <PeekCard
          key={file}
          review={review}
          file={file}
          files={[]}
          navigation={navigation}
          openInEditor={false}
          onClose={() => setPeeks(open => open.filter(other => other !== file))}
          act={() => undefined}
        />
      ))}
    </>
  )
}

const viewIn = (label: string) => EditorView.findFromDOM(screen.getByRole('region', { name: label }).querySelector('.cm-editor') as HTMLElement)!
const cursorLine = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head).number

const pressF12 = async (view: EditorView) => {
  act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 6 } }))
  fireEvent.keyDown(view.contentDOM, { key: 'F12', code: 'F12', keyCode: 123 })
}

beforeEach(() => {
  vi.stubGlobal('fetch', async (input: string) => new Response(JSON.stringify({ text: input.includes('src%2Fb.ts') ? fileText('b') : fileText('a') }), { status: 200 }))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('code navigation', () => {
  it('goes to the chunk showing a definition hidden in the current one, and flashes it', async () => {
    render(<Page target={{ file: 'src/a.ts', line: 9 }} />)
    await pressF12(viewIn('Chunk 1'))
    await waitFor(() => expect(cursorLine(viewIn('Chunk 2'))).toBe(9))
    expect(screen.getByRole('region', { name: 'Chunk 2' })).toHaveClass('animate-flash')
    expect(screen.queryByRole('region', { name: /^Peek/ })).not.toBeInTheDocument()
  })

  it('opens a closable peek card for a definition in a file not shown', async () => {
    render(<Page target={{ file: 'src/b.ts', line: 4 }} />)
    await pressF12(viewIn('Chunk 1'))
    const peek = await screen.findByRole('region', { name: 'Peek of src/b.ts' })
    await waitFor(() => expect(cursorLine(viewIn('Peek of src/b.ts'))).toBe(4))
    expect(peek).toHaveTextContent('const b4 = 4')

    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('region', { name: 'Peek of src/b.ts' })).not.toBeInTheDocument()
  })

  it('opens a peek card for a definition on a line no chunk shows', async () => {
    render(<Page target={{ file: 'src/a.ts', line: 6 }} />)
    await pressF12(viewIn('Chunk 1'))
    await screen.findByRole('region', { name: 'Peek of src/a.ts' })
    await waitFor(() => expect(cursorLine(viewIn('Peek of src/a.ts'))).toBe(6))
  })
})

describe('useNavigation', () => {
  it('gives no navigation when the server has no language server', () => {
    const { result } = renderHook(() => useNavigation({ root: ROOT, navigation: false, openInEditor: false }))
    expect(result.current.navigation).toBeUndefined()
  })
})

describe('languageIdOf', () => {
  it.each([
    ['a.ts', 'typescript'],
    ['a.tsx', 'typescriptreact'],
    ['a.mjs', 'javascript'],
    ['a.jsx', 'javascriptreact'],
    ['a.md', undefined],
  ])('maps %s to %s', (file, id) => {
    expect(languageIdOf(file)).toBe(id)
  })
})

describe('OpenInEditor', () => {
  it('asks the server to open the file at the line', async () => {
    const requests: { path: string; body: unknown }[] = []
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      requests.push({ path, body: JSON.parse(String(init.body)) })
      return new Response('{}', { status: 200 })
    })
    render(<OpenInEditor file="src/a.ts" line={7} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open in editor' }))
    expect(requests).toEqual([{ path: '/api/open', body: { file: 'src/a.ts', line: 7 } }])
  })
})
