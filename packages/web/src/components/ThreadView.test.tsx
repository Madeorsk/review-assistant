import type { Thread } from '@review-assistant/core'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Composer, ThreadView } from './ThreadView.tsx'

const at = '2026-11-28T10:00:00.000Z'
const aThread = (overrides: Partial<Thread> = {}): Thread => ({
  id: 't1',
  anchor: { file: 'src/a.ts', range: { start: 2, end: 3 }, snippet: 'const b = 3' },
  kind: 'live',
  status: 'proposed',
  applyNow: false,
  autoApplied: false,
  messages: [
    { id: 'm1', author: 'user', text: 'Why 3?', at },
    { id: 'm2', author: 'agent', text: 'Make it 2.', at },
  ],
  ...overrides,
})

const baseProps = () => ({ anchor: 'src/a.ts:2-3', onReply: vi.fn(), onValidate: vi.fn(), onApplyNow: vi.fn(), onSolve: vi.fn() })

describe('ThreadView', () => {
  it('shows its anchor, badges and messages', () => {
    render(<ThreadView thread={aThread({ applyNow: true })} {...baseProps()} />)
    expect(screen.getByText('src/a.ts:2-3')).toBeInTheDocument()
    expect(screen.getByText('live')).toBeInTheDocument()
    expect(screen.getByText('apply now')).toBeInTheDocument()
    expect(screen.getByText('Why 3?')).toBeInTheDocument()
    expect(screen.getByText('Make it 2.')).toBeInTheDocument()
  })

  it('renders messages as Markdown', () => {
    const messages = [{ id: 'm1', author: 'agent' as const, text: 'Use **2** in `b`:\n\n- simpler', at }]
    render(<ThreadView thread={aThread({ messages })} {...baseProps()} />)
    expect(screen.getByText('2', { selector: 'strong' })).toBeInTheDocument()
    expect(screen.getByText('b', { selector: 'code' })).toBeInTheDocument()
    expect(screen.getByText('simpler', { selector: 'ul > li' })).toBeInTheDocument()
  })

  it('says Claude is answering while the last message is the user’s, and nothing once answered', () => {
    const { rerender } = render(<ThreadView thread={aThread({ status: 'open', messages: [{ id: 'm1', author: 'user', text: 'Why 3?', at }] })} {...baseProps()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Claude is answering…')
    rerender(<ThreadView thread={aThread()} {...baseProps()} />)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('says Claude is applying the fix once validated', () => {
    render(<ThreadView thread={aThread({ status: 'validated' })} {...baseProps()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Claude is applying the fix…')
  })

  it('replies, then clears the box, ignoring blank replies', async () => {
    const props = baseProps()
    render(<ThreadView thread={aThread()} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(props.onReply).not.toHaveBeenCalled()
    await userEvent.type(screen.getByLabelText('Reply'), 'Fine')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(props.onReply).toHaveBeenCalledWith('Fine')
    expect(screen.getByLabelText('Reply')).toHaveValue('')
  })

  it('validates a proposal, only while proposed', async () => {
    const props = baseProps()
    const { rerender } = render(<ThreadView thread={aThread()} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: 'Validate proposal' }))
    expect(props.onValidate).toHaveBeenCalled()
    rerender(<ThreadView thread={aThread({ status: 'open' })} {...props} />)
    expect(screen.queryByRole('button', { name: 'Validate proposal' })).not.toBeInTheDocument()
  })

  it('toggles apply now on live threads only', async () => {
    const props = baseProps()
    const { rerender } = render(<ThreadView thread={aThread()} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: 'Apply now' }))
    expect(props.onApplyNow).toHaveBeenCalledWith(true)
    rerender(<ThreadView thread={aThread({ kind: 'batched' })} {...props} />)
    expect(screen.queryByRole('button', { name: 'Apply now' })).not.toBeInTheDocument()
  })

  it('resolves', async () => {
    const props = baseProps()
    render(<ThreadView thread={aThread()} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    expect(props.onSolve).toHaveBeenCalled()
  })

  it('marks a draft as sent with the batch, offering to discard it', () => {
    render(<ThreadView thread={aThread({ kind: 'batched', status: 'draft' })} {...baseProps()} />)
    expect(screen.getByText('draft, sent with the batch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Validate proposal' })).not.toBeInTheDocument()
  })

  it('folds a solved thread into one line with its first message', async () => {
    render(<ThreadView thread={aThread({ status: 'solved' })} {...baseProps()} />)
    const line = screen.getByRole('button', { name: 'Resolved thread on src/a.ts:2-3' })
    expect(line).toHaveTextContent('Why 3?')
    expect(screen.queryByText('Make it 2.')).not.toBeInTheDocument()
    expect(screen.queryByText('const b = 3')).not.toBeInTheDocument()
  })

  it('expands a solved thread with its original snippet and no actions, and folds it back', async () => {
    render(<ThreadView thread={aThread({ status: 'solved', autoApplied: true })} {...baseProps()} />)
    await userEvent.click(screen.getByRole('button', { name: /Resolved thread/ }))
    const snippet = screen.getByRole('region', { name: 'Code block' })
    expect(snippet).toHaveTextContent('const b = 3')
    await waitFor(() => expect(snippet.querySelector('.cm-line span')).toHaveTextContent('const'))
    expect(screen.getByText('Make it 2.')).toBeInTheDocument()
    expect(screen.getByText('auto-applied')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resolve' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Validate proposal' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Fold' }))
    expect(screen.queryByText('Make it 2.')).not.toBeInTheDocument()
  })

  it('reopens a solved thread with a reply', async () => {
    const props = baseProps()
    render(<ThreadView thread={aThread({ status: 'solved' })} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: /Resolved thread/ }))
    await userEvent.type(screen.getByLabelText('Reply to reopen'), 'Not quite')
    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }))
    expect(props.onReply).toHaveBeenCalledWith('Not quite')
  })

  it('stays open with its answer when the agent solves it while shown', () => {
    const props = baseProps()
    const { rerender } = render(<ThreadView thread={aThread({ status: 'open' })} {...props} />)
    rerender(<ThreadView thread={aThread({ status: 'solved' })} {...props} />)
    expect(screen.getByText('Make it 2.')).toBeInTheDocument()
    expect(screen.getByLabelText('Reply to reopen')).toBeInTheDocument()
  })

  it('folds once resolved by the user', async () => {
    const props = baseProps()
    const { rerender } = render(<ThreadView thread={aThread({ status: 'open' })} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    rerender(<ThreadView thread={aThread({ status: 'solved' })} {...props} />)
    expect(screen.getByRole('button', { name: 'Resolved thread on src/a.ts:2-3' })).toBeInTheDocument()
    expect(screen.queryByText('Make it 2.')).not.toBeInTheDocument()
  })


  it('shows a solved test challenge with its label and no snippet', async () => {
    render(<ThreadView thread={aThread({ status: 'solved', anchor: { testId: 'x1' } })} {...baseProps()} anchor="test: b is 3" />)
    await userEvent.click(screen.getByRole('button', { name: 'Resolved thread on test: b is 3' }))
    expect(screen.getByRole('article', { name: 'Thread on test: b is 3' })).toBeInTheDocument()
    expect(screen.queryByText('const b = 3')).not.toBeInTheDocument()
  })
})

describe('Composer', () => {
  it('submits a live comment by default', async () => {
    const onSubmit = vi.fn()
    render(<Composer rangeLabel="src/a.ts:2-3" onSubmit={onSubmit} />)
    await userEvent.type(screen.getByLabelText('Comment'), 'Rename')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'live', applyNow: false, text: 'Rename' })
  })

  it('submits with Ctrl+Enter or Cmd+Enter, and a plain Enter adds a line', async () => {
    const onSubmit = vi.fn()
    render(<Composer rangeLabel="src/a.ts:2-3" onSubmit={onSubmit} />)
    const box = screen.getByLabelText('Comment')
    await userEvent.type(box, 'Rename{Enter}it')
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.type(box, '{Control>}{Enter}{/Control}')
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'live', applyNow: false, text: 'Rename\nit' })
    expect(box).toHaveValue('')

    await userEvent.type(box, 'Again{Meta>}{Enter}{/Meta}')
    expect(onSubmit).toHaveBeenLastCalledWith({ kind: 'live', applyNow: false, text: 'Again' })
  })

  it('submits a live comment flagged apply now', async () => {
    const onSubmit = vi.fn()
    render(<Composer rangeLabel="src/a.ts:2-3" onSubmit={onSubmit} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Apply now' }))
    await userEvent.type(screen.getByLabelText('Comment'), 'Typo')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'live', applyNow: true, text: 'Typo' })
  })

  it('submits a batched comment, never with apply now', async () => {
    const onSubmit = vi.fn()
    render(<Composer rangeLabel="src/a.ts:2-3" onSubmit={onSubmit} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Apply now' }))
    await userEvent.click(screen.getByLabelText('Batched: sent with the batch'))
    expect(screen.queryByLabelText('Apply now')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Comment'), 'Later')
    await userEvent.click(screen.getByRole('button', { name: 'Comment' }))
    expect(onSubmit).toHaveBeenCalledWith({ kind: 'batched', applyNow: false, text: 'Later' })
  })
})
