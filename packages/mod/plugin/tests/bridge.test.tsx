import { describe, expect, mock, test } from 'claude-code/testing'
import { capturePrompts, fakeRepo, REVIEW_PATH, startSession } from './support.ts'

const at = '2026-11-28T10:00:00.000Z'

const review = (threads: unknown[], batches: unknown[] = []) =>
  JSON.stringify({
    branch: 'feat/x',
    base: 'base123',
    head: 'head456',
    points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items: [{ kind: 'code', title: 'Item title', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'Uppercases' }], reviewed: false }],
    tests: [],
    nonCriticalFiles: [],
    threads,
    batches,
    revision: 1,
  })

const question = {
  id: 'q1',
  anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' },
  kind: 'live',
  status: 'open',
  applyNow: false,
  autoApplied: false,
  messages: [{ id: 'm1', author: 'user', text: 'Why uppercase?', at }],
}

const turn = { text: 'go', turnId: 'turn-1' }
const ended = { answer: 'done', durationMs: 1, isAborted: false, turnId: 'turn-1', reason: 'answer' } as never

describe('wake bridge', () => {
  test('wakes the agent once when the review file gets a new user message', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    await startSession($, on)

    files.set(REVIEW_PATH, review([question]))
    await clock.advance(3000)
    await clock.advance(3000)

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toBe('Review: 1 thread to answer. Call list_agent_queue and follow its instructions.')
  })

  test('waits for the running turn to end, then wakes', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    on('turn.start', () => ({ turnId: 'turn-1' }))
    on('turn.complete', () => ({ text: 'done' }))
    await startSession($, on)

    await $.turn.start(turn)
    files.set(REVIEW_PATH, review([question]))
    await clock.advance(3000)
    expect(prompts).toHaveLength(0)

    await $.turn.complete(ended)
    expect(prompts).toHaveLength(1)
  })

  test('ignores the end of a subagent turn while the main turn runs', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    on('turn.start', () => ({ turnId: 'turn-1' }))
    on('turn.complete', () => ({ text: 'done' }))
    await startSession($, on)

    await $.turn.start(turn)
    files.set(REVIEW_PATH, review([question]))
    await $.turn.complete({ ...(ended as object), agentId: 'sub-1' } as never)
    await clock.advance(3000)

    expect(prompts).toHaveLength(0)
  })

  test('leaves batched drafts alone', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    await startSession($, on)

    files.set(REVIEW_PATH, review([{ ...question, id: 'b1', kind: 'batched', status: 'draft' }]))
    await clock.advance(3000)
    expect(prompts).toHaveLength(0)
  })

  test('wakes the agent for the comments of a submitted batch', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    await startSession($, on)

    files.set(REVIEW_PATH, review([{ ...question, id: 'b1', kind: 'batched', status: 'open' }], [{ id: 'batch-1', threadIds: ['b1'], submittedAt: at }]))
    await clock.advance(3000)
    expect(prompts).toEqual(['Review: 1 thread to answer. Call list_agent_queue and follow its instructions.'])
  })

  test('wakes the agent right away on a comment from the pane', async ($, on) => {
    const prompts = capturePrompts(on)
    mock.clock(on)
    const files = fakeRepo(on)
    files.set(REVIEW_PATH, review([]))
    const ui = await $.ui.mount({
      plugin: 'review-assistant',
      surface: 'terminal',
      component: 'Pane',
      requestId: 'review-assistant',
      props: { title: 'Review', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
    })

    await ui.press({ key: 'comment' })
    await ui.input({ key: 'composer:text', text: 'Rename it' })

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toBe('Review: 1 thread to answer. Call list_agent_queue and follow its instructions.')
    await ui.unmount()
  })
})

describe('activity', () => {
  const ACTIVITY_PATH = '/repo/.claude/code-review/feat/x.activity'
  const recorded = (files: Map<string, string>) => JSON.parse(files.get(ACTIVITY_PATH) ?? 'null')?.text

  test('names each tool call as what the agent does, and clears it when the turn ends', async ($, on) => {
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    on('tool.call', () => ({ result: 'ok' }) as never)
    on('turn.start', () => ({ turnId: 'turn-1' }))
    on('turn.complete', () => ({ text: 'done' }))
    await startSession($, on)
    files.set(REVIEW_PATH, review([question]))

    await $.turn.start(turn)
    await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.ts' } as never)
    await clock.settle()
    expect(recorded(files)).toBe('Reading src/a.ts')

    await $.turn.complete(ended)
    expect(recorded(files)).toBeUndefined()
  })

  test('records nothing on a branch without a review', async ($, on) => {
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    on('tool.call', () => ({ result: 'ok' }) as never)
    await startSession($, on)

    await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.ts' } as never)
    await clock.settle()
    expect(files.has(ACTIVITY_PATH)).toBe(false)
  })
})
