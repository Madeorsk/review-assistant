import { describe, expect, it } from 'vitest'
import { queueInstructions, reviewInstructions } from './prompts.ts'
import { setupService } from './testing/service-setup.ts'

/** The JSON data a tool returns after its instructions. */
const dataOf = (text: string) => JSON.parse(text.slice(text.indexOf('\n{') + 1))

const anchor = { file: 'a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' }
const code = { kind: 'code' as const, title: 'Chunk title', file: 'a.ts', range: { start: 2, end: 2 }, note: 'Uppercases the value' }
const point = { rank: 1, title: 'Uppercase', explanation: 'The value is uppercased.', items: [code] }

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

  it('read only the points, tests and threads on the given files or points', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const why = { rank: 2, title: 'Why', explanation: 'e', items: [{ kind: 'text', title: 'Why', markdown: 'Because.' }] }
    await call('set_review_points', { points: [point, why] })
    await call('set_tests', { tests: [{ file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works' }] })
    const { points, tests } = (await service.read())!
    const { threadId: onCode } = await service.user.comment({ anchor, kind: 'live', text: 'a' })
    const { threadId: onTest } = await service.user.challenge(tests[0].id, { kind: 'live', text: 'b' })
    const { threadId: onWhy } = await service.user.comment({ anchor: { pointId: points[1].id, item: 0, title: 'Why' }, kind: 'live', text: 'c' })
    const ids = (slice: { points: { id: string }[]; tests: { id: string }[]; threads: { id: string }[] }) => ({
      points: slice.points.map(p => p.id),
      tests: slice.tests.map(t => t.id),
      threads: slice.threads.map(t => t.id),
    })

    expect(ids(JSON.parse((await call('read_review', { files: ['a.ts'] })).text))).toEqual({ points: [points[0].id], tests: [], threads: [onCode] })
    expect(ids(JSON.parse((await call('read_review', { files: ['b.test.ts'] })).text))).toEqual({ points: [], tests: [tests[0].id], threads: [onTest] })
    expect(ids(JSON.parse((await call('read_review', { pointIds: [points[1].id] })).text))).toEqual({ points: [points[1].id], tests: [], threads: [onWhy] })
    expect(JSON.parse((await call('read_review')).text).threads).toHaveLength(3)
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

  it('keep the id but uncheck a review point set again with changed items', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    await call('set_review_points', { points: [{ ...point, items: [{ ...code, range: { start: 1, end: 2 } }] }] })
    expect((await service.read())!.points[0]).toMatchObject({ id, reviewed: false })
  })

  it('name the review points a replacement deletes, and how to undo it', async () => {
    const { call } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point, { ...point, title: 'Other', rank: 2 }] })
    expect((await call('set_review_points', { points: [] })).text).toBe('Saved, revision 3. Deleted 2 points: Uppercase, Other. To undo, restore_review revision 2.')
    expect((await call('set_review_points', { points: [point] })).text).toBe('Saved, revision 4.')
  })

  it('restore a version from the history, with its ids and checks, as a new revision', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    await call('set_review_points', { points: [] })

    const history = JSON.parse((await call('list_review_history')).text)
    expect(history[0]).toEqual({ revision: 3, points: ['Uppercase'], tests: 0, threads: 0 })
    expect((await call('restore_review', { revision: 3 })).text).toBe('Restored revision 3. Saved, revision 5.')
    expect((await service.read())!.points.map(p => [p.id, p.reviewed])).toEqual([[id, true]])
  })

  it('refuse to restore a revision missing from the history', async () => {
    const { call } = setupService()
    await call('start_review')
    expect(await call('restore_review', { revision: 9 })).toMatchObject({ isError: true, text: 'No revision 9 in the review history' })
  })

  it('read the history size in effect: the narrowest scope setting it, else 10', async () => {
    const { call } = setupService()
    await call('start_review')
    const historySize = async () => JSON.parse((await call('read_review_settings')).text).historySize
    expect(await historySize()).toBe(10)
    await call('set_review_settings', { scope: 'user', historySize: 7 })
    expect(await historySize()).toBe(7)
    await call('set_review_settings', { scope: 'repo', historySize: 5 })
    expect(await historySize()).toBe(5)
    expect((await call('set_review_settings', { scope: 'review', historySize: 2 })).text).toBe('Saved the review settings: {"historySize":2}.')
    expect(await historySize()).toBe(2)
    await call('set_review_settings', { scope: 'review', historySize: null })
    expect(await historySize()).toBe(5)
  })

  it('store each scope in its own file', async () => {
    const { call, files } = setupService()
    await call('start_review')
    for (const [scope, historySize] of [['review', 1], ['repo', 2], ['user', 3]] as const) await call('set_review_settings', { scope, historySize })
    const { scopes } = JSON.parse((await call('read_review_settings')).text)
    expect(scopes).toEqual([
      { scope: 'review', path: '.claude/code-review/feat/x.settings', settings: { historySize: 1 } },
      { scope: 'repo', path: '.claude/code-review/.settings.json', settings: { historySize: 2 } },
      { scope: 'user', path: '/home/me/.claude/code-review/settings.json', settings: { historySize: 3 } },
    ])
    expect(JSON.parse(files.get('.claude/code-review/.settings.json')!)).toEqual({ historySize: 2 })
  })

  it('report a settings file it cannot read, and skip it for the history size', async () => {
    const { call, files } = setupService()
    await call('start_review')
    await call('set_review_settings', { scope: 'user', historySize: 4 })
    files.set('.claude/code-review/.settings.json', '{ "historySize": -1 }')
    const { historySize, scopes } = JSON.parse((await call('read_review_settings')).text)
    expect(historySize).toBe(4)
    expect(scopes[1].error).toContain('Invalid settings in .claude/code-review/.settings.json')
  })

  it('keep as many versions to restore as the settings say', async () => {
    const { call } = setupService()
    await call('start_review')
    await call('set_review_settings', { scope: 'review', historySize: 2 })
    for (const title of ['A', 'B', 'C']) await call('set_review_points', { points: [{ ...point, title }] })
    expect(JSON.parse((await call('list_review_history')).text).map((version: { points: string[] }) => version.points)).toEqual([['B'], ['A']])
  })

  it('keep the verdicts of tests set again unchanged, and name the tests that lost theirs', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const works = { file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works' }
    const fails = { file: 'b.test.ts', range: { start: 2, end: 2 }, title: 'fails' }
    await call('set_tests', { tests: [works, fails] })
    for (const test of (await service.read())!.tests) await service.user.setVerdict(test.id, 'ok')

    const added = { file: 'b.test.ts', range: { start: 3, end: 3 }, title: 'added' }
    expect((await call('set_tests', { tests: [works, fails, added] })).text).toBe('Saved, revision 5.')
    expect((await service.read())!.tests.map(test => [test.title, test.verdict])).toEqual([
      ['works', 'ok'],
      ['fails', 'ok'],
      ['added', 'none'],
    ])

    expect((await call('set_tests', { tests: [{ ...works, title: 'still works' }, added] })).text).toBe(
      'Saved, revision 6. Deleted or changed 2 tests, which lost their verdicts: works, fails. To undo, restore_review revision 5.',
    )
  })

  it('reject a test summary over 10 words as a tool error', async () => {
    const { call } = setupService()
    await call('start_review')
    const result = await call('set_tests', {
      tests: [{ file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works', summary: 'one two three four five six seven eight nine ten eleven' }],
    })
    expect(result.isError).toBe(true)
  })

  it('list threads awaiting the agent and threads ready to fix, leaving out drafts until their batch is sent', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId: question } = await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    const { threadId: urgent } = await service.user.comment({ anchor, kind: 'live', applyNow: true, text: 'rename' })
    const { threadId: later } = await service.user.comment({ anchor, kind: 'batched', text: 'later' })

    const before = await call('list_agent_queue')
    expect(before.text.startsWith(queueInstructions)).toBe(true)
    expect(dataOf(before.text).awaiting.map((t: { id: string }) => t.id)).toEqual([question, urgent])

    await service.user.submitBatch()
    const queue = dataOf((await call('list_agent_queue')).text)
    expect(queue.awaiting.map((t: { id: string }) => t.id)).toEqual([question, urgent, later])
    expect(queue.readyToFix.map((t: { id: string }) => t.id)).toEqual([urgent])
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

  it('answer a write with the saved revision, not the whole review', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId } = await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    expect(await call('reply_thread', { threadId, text: 'Because.' })).toEqual({ text: `Saved, revision ${(await service.read())!.revision}.` })
  })

  it('report a refused transition as a tool error', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const { threadId } = await service.user.comment({ anchor, kind: 'batched', text: 'x' })
    const result = await call('auto_apply_thread', { threadId, text: 'done' })
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('waits for its batch') })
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

  it('take items of every kind, refusing a walkthrough step outside its code item', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const steps = [{ text: 'Uppercased here', item: 0, lines: { start: 2, end: 2 }, nodes: ['upper'] }]
    const items = [
      code,
      { kind: 'diagram', title: 'Flow', svg: '<svg viewBox="0 0 1 1"/>' },
      { kind: 'image', title: 'Screen', path: 'docs/screen.png' },
      { kind: 'text', title: 'Why', markdown: 'Names must shout.' },
      { kind: 'walkthrough', title: 'Run', steps },
    ]
    expect((await call('set_review_points', { points: [{ ...point, items }] })).isError).toBeUndefined()
    expect((await service.read())!.points[0].items).toEqual(items)

    const result = await call('set_review_points', { points: [{ ...point, items: [code, { kind: 'walkthrough', title: 'Run', steps: [{ ...steps[0], lines: { start: 1, end: 3 } }] }] }] })
    expect(result).toMatchObject({ isError: true, text: expect.stringContaining('inside item 0') })
  })

  it('refuse text too long to read at a glance', async () => {
    const { call } = setupService()
    await call('start_review')
    const long = Array.from({ length: 41 }, () => 'word').join(' ')
    expect(await call('set_review_points', { points: [{ ...point, explanation: long }] })).toMatchObject({ isError: true, text: expect.stringContaining('under 40 words') })
  })

  it('uncheck review points whose items a fix moved', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    const items = [{ ...code, range: { start: 3, end: 4 } }]
    await call('update_review_points', { points: [{ id, items }] })
    expect((await service.read())!.points[0]).toMatchObject({ items, reviewed: false })
  })

  it('patch one field of an item, keeping the other items and fields', async () => {
    const { call, service } = setupService()
    await call('start_review')
    const why = { kind: 'text', title: 'Why', markdown: 'Because.' }
    await call('set_review_points', { points: [{ ...point, items: [code, why] }] })
    const [{ id }] = (await service.read())!.points
    await service.user.setReviewed(id, true)
    await call('update_review_points', { points: [{ id, itemChanges: [{ index: 0, range: { start: 1, end: 3 } }] }] })
    expect((await service.read())!.points[0]).toMatchObject({ items: [{ ...code, range: { start: 1, end: 3 } }, why], reviewedItems: [1] })
  })

  it('refuse a patch on a field the item lacks, an unknown item or too many words, leaving the review unchanged', async () => {
    const { call, service } = setupService()
    await call('start_review')
    await call('set_review_points', { points: [point] })
    const before = await service.read()
    const [{ id }] = before!.points
    const long = Array.from({ length: 26 }, () => 'word').join(' ')
    expect(await call('update_review_points', { points: [{ id, itemChanges: [{ index: 0, markdown: 'm' }] }] })).toMatchObject({
      isError: true,
      text: expect.stringContaining('code item, without markdown'),
    })
    expect(await call('update_review_points', { points: [{ id, itemChanges: [{ index: 3, note: 'n' }] }] })).toMatchObject({ isError: true })
    expect(await call('update_review_points', { points: [{ id, itemChanges: [{ index: 0, note: long }] }] })).toMatchObject({
      isError: true,
      text: expect.stringContaining('under 25 words'),
    })
    expect(await service.read()).toEqual(before)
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
