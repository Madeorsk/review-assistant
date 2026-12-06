import { describe, expect, it } from 'vitest'
import { queueInstructions, reviewInstructions } from './prompts.ts'
import { setupService } from './testing/service-setup.ts'

/** The JSON data a tool returns after its instructions. */
const dataOf = (text: string) => JSON.parse(text.slice(text.indexOf('\n{') + 1))

const anchor = { file: 'a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' }
const point = { rank: 1, title: 'Uppercase', explanation: 'The value is uppercased.', chunks: [{ title: 'Chunk title', file: 'a.ts', range: { start: 2, end: 2 }, note: 'Uppercases the value' }] }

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
    expect(result.text.startsWith(reviewInstructions)).toBe(true)
    const { review, files } = dataOf(result.text)
    expect(review).toMatchObject({ branch: 'feat/x', head: repo.git('rev-parse', 'HEAD').trim(), revision: 1 })
    expect(files.map((f: { path: string }) => f.path)).toEqual(['a.ts', 'b.test.ts'])
  })

  it('keep threads when starting again on a new head', async () => {
    const { call, service, repo } = setupService()
    await call('start_review')
    await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    const head = repo.commit({ 'a.ts': 'one\nTwo\nthree\n' })
    const { review } = dataOf((await call('start_review')).text)
    expect(review.head).toBe(head)
    expect(review.threads).toHaveLength(1)
  })

  it('tell the agent to start when no review exists', async () => {
    const { call } = setupService()
    expect((await call('read_review')).text).toContain('Run start_review first')
  })

  it('keep the id and check of a review point set again unchanged', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    await call('set_review_points', { points: [point, { ...point, title: 'Other', rank: 2 }] })
    expect((await service.read())!.points.map(p => [p.id === id, p.reviewed])).toEqual([
      [true, true],
      [false, false],
    ])
  })

  it('keep the id but uncheck a review point set again with changed chunks', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    await call('set_review_points', { points: [{ ...point, chunks: [{ ...point.chunks[0], range: { start: 1, end: 2 } }] }] })
    expect((await service.read())!.points[0]).toMatchObject({ id, reviewed: false })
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

    const { text } = await call('list_agent_queue')
    expect(text.startsWith(queueInstructions)).toBe(true)
    const queue = dataOf(text)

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

  it('take a diagram and walkthrough steps with the points, refusing a step outside its chunk', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const steps = [{ text: 'Uppercased here', chunk: 0, lines: { start: 2, end: 2 }, nodes: ['upper'] }]
    expect((await call('set_review_points', { points: [{ ...point, diagram: '<svg viewBox="0 0 1 1"/>', steps }] })).isError).toBeUndefined()
    expect((await service.read())!.points[0]).toMatchObject({ diagram: '<svg viewBox="0 0 1 1"/>', steps })

    const result = await call('set_review_points', { points: [{ ...point, steps: [{ ...steps[0], lines: { start: 1, end: 3 } }] }] })
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('inside chunk 0') })
  })

  it('uncheck review points whose chunks a fix moved', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    const chunks = [{ ...point.chunks[0], range: { start: 3, end: 4 } }]
    await call('update_review_points', { points: [{ id, chunks }] })
    expect((await service.read())!.points[0]).toMatchObject({ chunks, reviewed: false })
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
