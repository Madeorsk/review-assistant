import { describe, expect, it } from 'vitest'
import { setupService } from './testing/service-setup.ts'

const anchor = { file: 'a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' }
const part = { file: 'a.ts', range: { start: 2, end: 2 }, rank: 1, reason: 'Uppercases the value' }

describe('agent tools', () => {
  it('describe their input as a JSON Schema object', () => {
    const { tools } = setupService()
    for (const tool of tools) {
      expect(tool.inputSchema).toMatchObject({ type: 'object' })
      expect(tool.inputSchema).not.toHaveProperty('$schema')
    }
  })

  it('start a review from the branch diff and list the changed files', async () => {
    const { call, repo } = setupService()
    const result = await call('start_review')
    const { review, files } = JSON.parse(result.text)
    expect(review).toMatchObject({ branch: 'feat/x', head: repo.git('rev-parse', 'HEAD').trim(), revision: 1 })
    expect(files.map((f: { path: string }) => f.path)).toEqual(['a.ts', 'b.test.ts'])
  })

  it('keep threads when starting again on a new head', async () => {
    const { call, service, repo } = setupService()
    await call('start_review')
    await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    const head = repo.commit({ 'a.ts': 'one\nTwo\nthree\n' })
    const { review } = JSON.parse((await call('start_review')).text)
    expect(review.head).toBe(head)
    expect(review.threads).toHaveLength(1)
  })

  it('tell the agent to start when no review exists', async () => {
    const { call } = setupService()
    expect((await call('read_review')).text).toContain('Run start_review first')
  })

  it('keep the check of a critical part set again unchanged', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_critical_parts', { parts: [part] })
    const [{ id }] = (await service.read())!.criticalParts
    await service.user.setReviewed({ kind: 'part', id }, true)
    await call('set_critical_parts', { parts: [part, { ...part, range: { start: 3, end: 3 }, rank: 2 }] })
    expect((await service.read())!.criticalParts.map(p => p.reviewed)).toEqual([true, false])
  })

  it('reject a test summary over 10 words as a tool error', async () => {
    const { call } = setupService()
    await call('start_review')
    const result = await call('set_tests', {
      tests: [{ file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works', summary: 'one two three four five six seven eight nine ten eleven' }],
    })
    expect(result.isError).toBe(true)
  })

  it('list threads awaiting the agent, live threads ready to fix, and pending batches', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId: question } = await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    const { threadId: urgent } = await service.user.comment({ anchor, kind: 'live', applyNow: true, text: 'rename' })
    const { threadId: later } = await service.user.comment({ anchor, kind: 'batched', text: 'later' })
    await call('propose_fix', { threadId: later, text: 'do X' })
    await service.user.validate(later)
    await service.user.submitBatch()

    const queue = JSON.parse((await call('list_agent_queue')).text)

    expect(queue.awaiting.map((t: { id: string }) => t.id)).toEqual([question, urgent])
    expect(queue.readyToFix.map((t: { id: string }) => t.id)).toEqual([urgent])
    expect(queue.batches[0].threads.map((t: { id: string }) => t.id)).toEqual([later])
  })

  it('run a live thread from question to solved', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId } = await service.user.comment({ anchor, kind: 'live', text: 'lowercase?' })
    await call('reply_thread', { threadId, text: 'Spec says uppercase. Change it?' })
    await service.user.reply(threadId, 'yes')
    await call('propose_fix', { threadId, text: 'Lowercase it.' })
    await service.user.validate(threadId)
    await call('solve_thread', { threadId, text: 'Fixed in abc123' })
    const thread = (await service.read())!.threads[0]
    expect(thread.status).toBe('solved')
    expect(thread.messages.map(m => m.author)).toEqual(['user', 'agent', 'user', 'agent', 'agent'])
  })

  it('report a refused transition as a tool error', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId } = await service.user.comment({ anchor, kind: 'batched', text: 'x' })
    const result = await call('auto_apply_thread', { threadId, text: 'done' })
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('only live threads') })
  })

  it('reopen a validated thread', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId } = await service.user.comment({ anchor, kind: 'live', text: 'x' })
    await call('propose_fix', { threadId, text: 'p' })
    await service.user.validate(threadId)
    await call('reopen_thread', { threadId, text: 'Your note changes the fix.' })
    expect((await service.read())!.threads[0].status).toBe('open')
  })

  it('uncheck critical parts moved by a fix', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_critical_parts', { parts: [part] })
    const [{ id }] = (await service.read())!.criticalParts
    await service.user.setReviewed({ kind: 'part', id }, true)
    await call('update_critical_parts', { parts: [{ id, range: { start: 3, end: 4 } }] })
    expect((await service.read())!.criticalParts[0]).toMatchObject({ range: { start: 3, end: 4 }, reviewed: false })
  })

  it('reject invalid input without running', async () => {
    const { call } = setupService()
    const result = await call('reply_thread', { threadId: 1 })
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('Invalid input') })
  })

  it('report a missing review as a tool error', async () => {
    const { call } = setupService()
    expect((await call('list_agent_queue')).isError).toBe(true)
  })
})
