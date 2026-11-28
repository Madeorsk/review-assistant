import { describe, expect, it } from 'vitest'
import {
  addAgentMessage,
  addUserMessage,
  autoApply,
  changeThread,
  isAwaitingAgent,
  isReadyToFix,
  isWaitingForBatch,
  openThread,
  propose,
  reopen,
  setApplyNow,
  solve,
  ThreadNotFoundError,
  ThreadTransitionError,
  validate,
} from './thread.ts'
import { aReview, aThread } from './testing/fixtures.ts'

const at = '2026-11-28T10:00:00.000Z'
const msg = (id: string, text = id) => ({ id, text, at })
const anchor = { file: 'src/a.ts', range: { start: 1, end: 2 }, snippet: 'x' }

const live = () => openThread({ id: 't', anchor, kind: 'live', message: msg('q') })
const batched = () => openThread({ id: 't', anchor, kind: 'batched', message: msg('q') })

describe('thread state machine', () => {
  it('opens with the user message, awaiting the agent', () => {
    const thread = live()
    expect(thread.status).toBe('open')
    expect(thread.messages).toEqual([{ id: 'q', text: 'q', at, author: 'user' }])
    expect(isAwaitingAgent(thread)).toBe(true)
  })

  it('stops awaiting once the agent answers, awaits again on the next user message', () => {
    const answered = addAgentMessage(live(), msg('a'))
    expect(isAwaitingAgent(answered)).toBe(false)
    expect(isAwaitingAgent(addUserMessage(answered, msg('b')))).toBe(true)
  })

  it('goes open, proposed, validated, solved', () => {
    const proposed = propose(live(), msg('p'))
    expect(proposed.status).toBe('proposed')
    const validated = validate(proposed)
    expect(validated.status).toBe('validated')
    expect(solve(validated, { ...msg('done'), author: 'agent' }).status).toBe('solved')
  })

  it('makes a validated live thread ready to fix', () => {
    expect(isReadyToFix(propose(live(), msg('p')))).toBe(false)
    expect(isReadyToFix(validate(propose(live(), msg('p'))))).toBe(true)
  })

  it('makes a live thread flagged apply now ready to fix without validation', () => {
    expect(isReadyToFix(openThread({ id: 't', anchor, kind: 'live', applyNow: true, message: msg('q') }))).toBe(true)
    expect(isReadyToFix(setApplyNow(live(), true))).toBe(true)
  })

  it('keeps a validated batched thread waiting for the batch', () => {
    const validated = validate(propose(batched(), msg('p')))
    expect(isWaitingForBatch(validated)).toBe(true)
    expect(isReadyToFix(validated)).toBe(false)
  })

  it('refuses apply now on batched threads', () => {
    expect(() => openThread({ id: 't', anchor, kind: 'batched', applyNow: true, message: msg('q') })).toThrow(ThreadTransitionError)
    expect(() => setApplyNow(batched(), true)).toThrow(ThreadTransitionError)
  })

  it('refuses to validate a thread without a proposal', () => {
    expect(() => validate(live())).toThrow(ThreadTransitionError)
  })

  it('auto-applies a live thread, solving it with the flag', () => {
    const thread = autoApply(live(), msg('fixed typo'))
    expect(thread).toMatchObject({ status: 'solved', autoApplied: true })
    expect(thread.messages.at(-1)).toMatchObject({ author: 'agent', text: 'fixed typo' })
  })

  it('refuses to auto-apply a batched thread', () => {
    expect(() => autoApply(batched(), msg('x'))).toThrow(ThreadTransitionError)
  })

  it('lets either side solve an answered question without a fix', () => {
    const answered = addAgentMessage(live(), msg('because'))
    expect(solve(answered, { ...msg('thanks'), author: 'user' }).status).toBe('solved')
    expect(solve(answered).status).toBe('solved')
  })

  it('keeps a validated thread validated when the user adds a message', () => {
    const thread = addUserMessage(validate(propose(live(), msg('p'))), msg('also rename it'))
    expect(thread.status).toBe('validated')
    expect(isAwaitingAgent(thread)).toBe(true)
  })

  it('lets the agent reopen or propose again on a validated thread', () => {
    const validated = validate(propose(live(), msg('p')))
    expect(reopen(validated, msg('needs more')).status).toBe('open')
    expect(propose(validated, msg('p2')).status).toBe('proposed')
  })

  it('refuses any change on a solved thread', () => {
    const solved = solve(live())
    for (const change of [
      () => addUserMessage(solved, msg('x')),
      () => addAgentMessage(solved, msg('x')),
      () => propose(solved, msg('x')),
      () => reopen(solved),
      () => setApplyNow(solved, true),
      () => solve(solved),
      () => autoApply(solved, msg('x')),
    ]) {
      expect(change).toThrow(ThreadTransitionError)
    }
    expect(isAwaitingAgent(solved)).toBe(false)
    expect(isReadyToFix({ ...solved, applyNow: true })).toBe(false)
  })
})

describe('changeThread', () => {
  it('replaces the thread in the review', () => {
    const review = aReview({ threads: [aThread({ id: 'a' }), aThread({ id: 'b' })] })
    const changed = changeThread(review, 'b', solve)
    expect(changed.threads.map(t => t.status)).toEqual(['open', 'solved'])
  })

  it('throws on an unknown thread', () => {
    expect(() => changeThread(aReview(), 'nope', t => t)).toThrow(ThreadNotFoundError)
  })
})
