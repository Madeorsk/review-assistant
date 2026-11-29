import type { CodeLine, LineSelection } from '@review-assistant/core'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { DiffView } from './DiffView.tsx'

const lines: CodeLine[] = [
  { kind: 'context', text: 'const a = 1', line: 1 },
  { kind: 'delete', text: 'const b = 2' },
  { kind: 'add', text: 'const b = 3', line: 2 },
  { kind: 'context', text: 'export { a, b }', line: 3 },
]

const Harness = ({ withComposer = false }) => {
  const [selection, setSelection] = useState<LineSelection>()
  return <DiffView path="a.ts" lines={lines} selection={selection} onSelectionChange={setSelection} composer={withComposer ? <textarea aria-label="Comment" /> : undefined} />
}

const row = (text: string) => screen.getAllByRole('row').find(element => element.querySelector('code')?.textContent === text)!
const selectedTexts = () =>
  screen
    .getAllByRole('row')
    .filter(element => element.getAttribute('aria-selected') === 'true')
    .map(element => element.querySelector('code')?.textContent)

describe('DiffView', () => {
  it('numbers head-side lines and leaves deleted lines unnumbered', () => {
    render(<Harness />)
    expect(within(row('const a = 1')).getByText('1')).toBeInTheDocument()
    expect(row('const b = 2')).not.toHaveAttribute('data-line')
    expect(row('const b = 3')).toHaveAttribute('data-line', '2')
  })

  it('selects a line on press', () => {
    render(<Harness />)
    fireEvent.mouseDown(row('const b = 3'))
    fireEvent.mouseUp(window)
    expect(selectedTexts()).toEqual(['const b = 3'])
  })

  it('selects a range by dragging, deleted lines inside shown but never numbered', () => {
    render(<Harness />)
    fireEvent.mouseDown(row('const a = 1'))
    fireEvent.mouseEnter(row('export { a, b }'))
    fireEvent.mouseUp(window)
    expect(selectedTexts()).toEqual(['const a = 1', 'const b = 3', 'export { a, b }'])
  })

  it('extends the selection with shift+press', () => {
    render(<Harness />)
    fireEvent.mouseDown(row('export { a, b }'))
    fireEvent.mouseUp(window)
    fireEvent.mouseDown(row('const a = 1'), { shiftKey: true })
    fireEvent.mouseUp(window)
    expect(selectedTexts()).toEqual(['const a = 1', 'const b = 3', 'export { a, b }'])
  })

  it('ignores presses on deleted lines', () => {
    render(<Harness />)
    fireEvent.mouseDown(row('const b = 2'))
    expect(selectedTexts()).toEqual([])
  })

  it('opens the composer under the last selected line once the drag ends', () => {
    render(<Harness withComposer />)
    fireEvent.mouseDown(row('const a = 1'))
    fireEvent.mouseEnter(row('const b = 3'))
    expect(screen.queryByLabelText('Comment')).not.toBeInTheDocument()
    fireEvent.mouseUp(window)
    const composer = screen.getByLabelText('Comment')
    expect(row('const b = 3').parentElement).toContainElement(composer)
  })

  it('highlights the code by the file language', async () => {
    render(<Harness />)
    await waitFor(() => expect(row('const a = 1').querySelectorAll('code span').length).toBeGreaterThan(1), { timeout: 5000 })
  })
})
