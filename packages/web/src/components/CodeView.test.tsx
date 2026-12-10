import { parseDiff, type LineRange } from '@review-assistant/core'
import { EditorView } from '@codemirror/view'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { diffMarks } from './code-extensions.ts'
import { CodeSettings } from './CodeSettings.tsx'
import { CodeView, type CodeBlock } from './CodeView.tsx'

const text = Array.from({ length: 12 }, (_, index) => `const v${index + 1} = ${index + 1}`).join('\n')

const [file] = parseDiff(
  [
    'diff --git a/a.ts b/a.ts',
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -4,4 +4,4 @@',
    ' const v4 = 4',
    '-const old5 = 5',
    '+const v5 = 5',
    ' const v6 = 6',
    ' const v7 = 7',
    '',
  ].join('\n'),
)

const Harness = ({ range, blocks = () => [] }: { range?: LineRange; blocks?: (selection: LineRange | undefined) => CodeBlock[] }) => {
  const [selection, setSelection] = useState<LineRange>()
  return (
    <>
      <output aria-label="selection">{selection ? `${selection.start}-${selection.end}` : 'none'}</output>
      <button type="button" onClick={() => setSelection(undefined)}>
        Clear
      </button>
      <CodeView path="a.ts" text={text} hunks={file.hunks} range={range} selection={selection} onSelectionChange={setSelection} blocks={blocks(selection)} />
    </>
  )
}

const lineTexts = () => [...document.querySelectorAll('.cm-line')].map(line => line.textContent)
const editor = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!

describe('CodeView', () => {
  it('shows the range only, the other lines behind bars counting them', () => {
    render(<Harness range={{ start: 4, end: 6 }} />)
    expect(lineTexts()).toEqual(['const v4 = 4', 'const v5 = 5', 'const v6 = 6'])
    expect(screen.getByRole('button', { name: '··· 3 hidden lines' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '··· 6 hidden lines' })).toBeInTheDocument()
  })

  it('shows hidden lines when their bar is pressed', () => {
    render(<Harness range={{ start: 4, end: 6 }} />)
    fireEvent.mouseDown(screen.getByRole('button', { name: '··· 3 hidden lines' }))
    expect(lineTexts().slice(0, 4)).toEqual(['const v1 = 1', 'const v2 = 2', 'const v3 = 3', 'const v4 = 4'])
    expect(screen.queryByRole('button', { name: '··· 3 hidden lines' })).not.toBeInTheDocument()
  })

  it('highlights the syntax of any language CodeMirror knows by file name, PHP included', async () => {
    const php = '<?php\n$product = $version->getAsset();\nreturn new Draft($product);'
    render(<CodeView path="src/Service/AssetProofing.php" text={php} hunks={[]} onSelectionChange={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.cm-line span').length).toBeGreaterThan(0))
    expect([...document.querySelectorAll('.cm-line span')].map(span => span.textContent)).toContain('return')
  })

  it('highlights Twig templates, their tags and the HTML around them', async () => {
    const twig = '{% if asset.ready %}\n  <p class="name">{{ asset.name }}</p>\n{% endif %}'
    render(<CodeView path="templates/asset/show.html.twig" text={twig} hunks={[]} onSelectionChange={() => {}} />)
    await waitFor(() => expect(document.querySelectorAll('.cm-line span').length).toBeGreaterThan(0))
    const tokens = [...document.querySelectorAll('.cm-line span')].map(span => span.textContent)
    expect(tokens).toEqual(expect.arrayContaining(['if', 'endif', 'p']))
  })

  it('shows the whole file without a range', () => {
    render(<Harness />)
    expect(lineTexts()).toHaveLength(12)
    expect(screen.queryByRole('button', { name: /hidden line/ })).not.toBeInTheDocument()
  })

  it("marks git's added lines and draws removed lines with their base line numbers", () => {
    render(<Harness range={{ start: 4, end: 6 }} />)
    expect([...document.querySelectorAll('.cm-added-line')].map(line => line.textContent)).toEqual(['const v5 = 5'])
    const removed = screen.getByLabelText('Removed lines')
    expect(removed).toHaveTextContent('5const old5 = 5')
    expect(removed.nextElementSibling).toHaveTextContent('const v5 = 5')
  })

  it('reports the lines the user selects, and clears the selection when told to', async () => {
    render(<Harness />)
    const view = editor()
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from + 3, head: view.state.doc.line(4).from + 1 }, userEvent: 'select' }))
    expect(screen.getByLabelText('selection')).toHaveTextContent('2-4')

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(view.state.selection.main.empty).toBe(true)
    expect(screen.getByLabelText('selection')).toHaveTextContent('none')
  })

  it('reports a mouse selection only once the button is released', () => {
    render(<Harness />)
    const view = editor()
    fireEvent.mouseDown(view.contentDOM, { button: 0 })
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(2).from, head: view.state.doc.line(3).to }, userEvent: 'select.pointer' }))
    expect(screen.getByLabelText('selection')).toHaveTextContent('none')
    act(() => void fireEvent.mouseUp(window))
    expect(screen.getByLabelText('selection')).toHaveTextContent('2-3')
  })

  it('reports no lines for a collapsed cursor', () => {
    render(<Harness />)
    const view = editor()
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(3).from }, userEvent: 'select' }))
    expect(screen.getByLabelText('selection')).toHaveTextContent('none')
  })

  it('draws blocks under their lines', () => {
    render(<Harness blocks={() => [{ key: 'thread-1', line: 5, node: <p>Why 5?</p> }]} />)
    const block = screen.getByText('Why 5?')
    const line = [...document.querySelectorAll('.cm-line')].find(element => element.textContent === 'const v5 = 5')!
    expect(line.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const next = [...document.querySelectorAll('.cm-line')].find(element => element.textContent === 'const v6 = 6')!
    expect(block.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('moves a block when its line changes, e.g. a composer under the selection', () => {
    render(<Harness blocks={selection => (selection ? [{ key: 'composer', line: selection.end, node: <textarea aria-label="Comment" /> }] : [])} />)
    const view = editor()
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(1).from, head: view.state.doc.line(2).to }, userEvent: 'select' }))
    const line2 = [...document.querySelectorAll('.cm-line')].find(element => element.textContent === 'const v2 = 2')!
    expect(line2.nextElementSibling).toContainElement(screen.getByLabelText('Comment'))
  })
})

describe('CodeSettings', () => {
  it('changes the code size of every code view, within bounds', async () => {
    render(
      <>
        <CodeSettings />
        <Harness />
      </>,
    )
    const group = screen.getByRole('group', { name: 'Code size' })
    const before = within(group).getByText(/px$/).textContent
    await userEvent.click(screen.getByRole('button', { name: 'Bigger code' }))
    const after = within(group).getByText(/px$/).textContent
    expect(Number.parseInt(after!)).toBe(Number.parseInt(before!) + 1)
    expect(screen.getByRole('region', { name: 'Code of a.ts' }).parentElement).toHaveStyle({ '--code-size': after })
  })

  it('remembers the chosen theme in this browser', async () => {
    render(<CodeSettings />)
    await userEvent.selectOptions(screen.getByRole('combobox'), 'Dracula')
    expect(JSON.parse(localStorage.getItem('review-assistant.code-settings')!).theme).toBe('Dracula')
  })
})

describe('diffMarks', () => {
  const marks = (lines: string[]) => diffMarks(parseDiff(['diff --git a/x b/x', '--- a/x', '+++ b/x', ...lines, ''].join('\n'))[0].hunks)

  it('places removed lines before the next head line', () => {
    expect(marks(['@@ -1,3 +1,2 @@', ' a', '-b', ' c'])).toEqual({ added: [], deleted: [{ before: 2, lines: [{ oldLine: 2, text: 'b' }] }] })
  })

  it('places removed lines ending a hunk after the last head line', () => {
    expect(marks(['@@ -1,2 +1,1 @@', ' a', '-b'])).toEqual({ added: [], deleted: [{ after: 1, lines: [{ oldLine: 2, text: 'b' }] }] })
  })

  it('places a file emptied of all lines before the first line', () => {
    expect(marks(['@@ -1,2 +0,0 @@', '-a', '-b']).deleted).toEqual([
      {
        before: 1,
        lines: [
          { oldLine: 1, text: 'a' },
          { oldLine: 2, text: 'b' },
        ],
      },
    ])
  })

  it('lists added head lines', () => {
    expect(marks(['@@ -1,1 +1,3 @@', ' a', '+b', '+c']).added).toEqual([2, 3])
  })
})

describe('ranges past the end of the file', () => {
  it('shows the lines that exist when a range runs past the end, and the whole file when it starts past it', () => {
    const { unmount } = render(<Harness range={{ start: 11, end: 40 }} />)
    expect(lineTexts()).toEqual(['const v11 = 11', 'const v12 = 12'])
    unmount()
    render(<Harness range={{ start: 30, end: 40 }} />)
    expect(lineTexts()).toHaveLength(12)
  })
})

describe('CodeView far from the screen', () => {
  it('measures its distance from what its scrolling ancestor shows, so code a little off screen is drawn ahead', () => {
    const roots: (Element | Document | null | undefined)[] = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(_: unknown, options?: IntersectionObserverInit) {
          roots.push(options?.root)
        }
        observe() {}
        disconnect() {}
      },
    )
    try {
      render(
        <main style={{ overflowY: 'auto' }}>
          <CodeView path="a.ts" text={text} hunks={file.hunks} onSelectionChange={() => undefined} />
        </main>,
      )
      expect(roots).toEqual([screen.getByRole('main')])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('CodeView dropped once far from the screen', () => {
  it('keeps the height of its whole box, border included, so the page does not move', async () => {
    const observers: { callback: (entries: { isIntersecting: boolean }[]) => void; targets: Element[] }[] = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        targets: Element[] = []
        constructor(readonly callback: (entries: { isIntersecting: boolean }[]) => void) {
          observers.push(this)
        }
        observe(target: Element) {
          this.targets.push(target)
        }
        unobserve() {}
        disconnect() {}
      },
    )
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('cm-editor') ? 398 : 400
      },
    })
    try {
      render(<CodeView path="a.ts" text={text} hunks={file.hunks} onSelectionChange={() => undefined} />)
      const box = screen.getByRole('region', { name: 'Code of a.ts' }).parentElement!
      const report = (entries: { isIntersecting: boolean }[]) => observers.find(observer => observer.targets.includes(box))!.callback(entries)
      act(() => report([{ isIntersecting: true }]))
      await waitFor(() => expect(box.querySelector('.cm-editor')).not.toBeNull())
      act(() => report([{ isIntersecting: false }]))
      expect(box.querySelector('.cm-editor')).toBeNull()
      expect(box.style.minHeight).toBe('400px')
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height)
      vi.unstubAllGlobals()
    }
  })
})
