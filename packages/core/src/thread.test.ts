import { describe, expect, it } from 'vitest'
import {
  addAgentMessage,
  addUserMessage,
  agentSolve,
  agentTask,
  autoApply,
  changeThread,
  isAwaitingAgent,
  isDraft,
  isReadyToFix,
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

  it('tells what the agent has to do: fix before answering, nothing on a draft or once answered', () => {
    expect(agentTask(live())).toBe('answering')
    expect(agentTask(addAgentMessage(live(), msg('a')))).toBeUndefined()
    expect(agentTask(validate(propose(live(), msg('p'))))).toBe('fixing')
    expect(agentTask(setApplyNow(live(), true))).toBe('fixing')
    expect(agentTask(batched())).toBeUndefined()
  })

  it('opens a batched comment as a draft the agent does not see', () => {
    const draft = batched()
    expect(draft.status).toBe('draft')
    expect(isDraft(draft)).toBe(true)
    expect(isAwaitingAgent(draft)).toBe(false)
    expect(isReadyToFix(draft)).toBe(false)
  })

  it('lets the user add to a draft, which stays a draft, or drop it', () => {
    const added = addUserMessage(batched(), msg('also this'))
    expect(added.status).toBe('draft')
    expect(added.messages.map(message => message.text)).toEqual(['q', 'also this'])
    expect(solve(added).status).toBe('solved')
  })

  it('refuses every agent action on a draft', () => {
    for (const act of [
      () => addAgentMessage(batched(), msg('a')),
      () => propose(batched(), msg('p')),
      () => reopen(batched()),
      () => agentSolve(batched()),
      () => autoApply(batched(), msg('x')),
    ]) {
      expect(act).toThrow(ThreadTransitionError)
    }
  })

  it('handles a sent batched thread like a live one: a validated proposal is ready to fix', () => {
    const sent = { ...batched(), status: 'open' as const }
    expect(isAwaitingAgent(sent)).toBe(true)
    expect(isReadyToFix(validate(propose(sent, msg('p'))))).toBe(true)
  })

  it('refuses apply now on a draft', () => {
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

  it('reopens a solved thread on a user reply, awaiting the agent and not fixing it', () => {
    const solved = agentSolve(setApplyNow(live(), true), msg('answer'))
    const reopened = addUserMessage(solved, msg('not quite'))
    expect(reopened).toMatchObject({ status: 'open', applyNow: false })
    expect(reopened.messages.at(-1)).toMatchObject({ author: 'user', text: 'not quite' })
    expect(agentTask(reopened)).toBe('answering')
  })

  it('refuses any other change on a solved thread', () => {
    const solved = solve(live())
    for (const change of [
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
