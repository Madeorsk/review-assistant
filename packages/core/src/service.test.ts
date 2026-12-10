import { describe, expect, it } from 'vitest'
import { EmptyBatchError } from './batch.ts'
import { UnknownEntryError } from './review.ts'
import { ReviewNotFoundError } from './store.ts'
import { setupService } from './testing/service-setup.ts'
import { ThreadTransitionError } from './thread.ts'

const anchor = { file: 'a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' }

describe('review service user actions', () => {
  it('opens a live thread on a line range', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId, review } = await service.user.comment({ anchor, kind: 'live', text: 'rename' })
    expect(review.threads).toEqual([
      expect.objectContaining({ id: threadId, anchor, kind: 'live', status: 'open', messages: [expect.objectContaining({ author: 'user', text: 'rename' })] }),
    ])
  })

  it('keeps a batched comment as a draft, hidden from the agent until the batch is submitted', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId, review } = await service.user.comment({ anchor, kind: 'batched', text: 'rename' })
    expect(review.threads[0]).toMatchObject({ id: threadId, kind: 'batched', status: 'draft' })
    expect((await service.agentQueue()).awaiting).toEqual([])
    await expect(service.agent.reply(threadId, 'sure')).rejects.toBeInstanceOf(ThreadTransitionError)
  })

  it('refuses apply now on a batched comment', async () => {
    const { service } = setupService()
    await service.start()
    await expect(service.user.comment({ anchor, kind: 'batched', applyNow: true, text: 'x' })).rejects.toBeInstanceOf(ThreadTransitionError)
  })

  const withTest = async () => {
    const setup = setupService()
    await setup.service.start()
    await setup.service.setTests([{ file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works' }])
    const [{ id }] = (await setup.service.read())!.tests
    return { ...setup, testId: id }
  }

  it('sets a test verdict to OK and back to none', async () => {
    const { service, testId } = await withTest()
    await service.user.setVerdict(testId, 'ok')
    expect((await service.read())!.tests[0].verdict).toBe('ok')
    await service.user.setVerdict(testId, 'none')
    expect((await service.read())!.tests[0].verdict).toBe('none')
  })

  it('challenges a test: its verdict becomes challenged and a thread opens on it', async () => {
    const { service, testId } = await withTest()
    const { threadId, review } = await service.user.challenge(testId, { kind: 'live', text: 'This never fails.' })
    expect(review.tests[0].verdict).toBe('challenged')
    expect(review.threads).toEqual([
      expect.objectContaining({ id: threadId, anchor: { testId }, kind: 'live', status: 'open', messages: [expect.objectContaining({ text: 'This never fails.' })] }),
    ])
  })

  it('challenges a test in a batched thread, a draft until the batch is submitted', async () => {
    const { service, testId } = await withTest()
    const { review } = await service.user.challenge(testId, { kind: 'batched', text: 'later' })
    expect(review.threads[0]).toMatchObject({ anchor: { testId }, kind: 'batched', status: 'draft' })
  })

  it('refuses to challenge, judge or comment an unknown test, leaving the review unchanged', async () => {
    const { service } = await withTest()
    await expect(service.user.challenge('nope', { kind: 'live', text: 'x' })).rejects.toBeInstanceOf(UnknownEntryError)
    await expect(service.user.setVerdict('nope', 'ok')).rejects.toBeInstanceOf(UnknownEntryError)
    await expect(service.user.comment({ anchor: { testId: 'nope' }, kind: 'live', text: 'x' })).rejects.toBeInstanceOf(UnknownEntryError)
    expect((await service.read())!.threads).toEqual([])
  })

  it('keeps the verdict of a test set again unchanged, and resets a changed one', async () => {
    const { service, testId } = await withTest()
    await service.user.setVerdict(testId, 'ok')
    await service.setTests([
      { file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works' },
      { file: 'b.test.ts', range: { start: 3, end: 4 }, title: 'works too' },
    ])
    expect((await service.read())!.tests.map(t => [t.id === testId, t.verdict])).toEqual([
      [true, 'ok'],
      [false, 'none'],
    ])
  })

  it('checks items one by one, the point once all are, and refuses an unknown item', async () => {
    const { service } = setupService()
    await service.start()
    await service.setReviewPoints([
      {
        rank: 1,
        title: 'P',
        explanation: 'e',
        items: [
          { kind: 'code', title: 'One', file: 'a.ts', range: { start: 1, end: 1 }, note: 'n' },
          { kind: 'image', title: 'Screen', path: 'docs/screen.png' },
        ],
      },
    ])
    const [{ id }] = (await service.read())!.points
    await service.user.setItemReviewed(id, 1, true)
    expect((await service.read())!.points[0]).toMatchObject({ reviewedItems: [1], reviewed: false })
    await service.user.setItemReviewed(id, 0, true)
    expect((await service.read())!.points[0].reviewed).toBe(true)
    await expect(service.user.setItemReviewed(id, 2, true)).rejects.toBeInstanceOf(UnknownEntryError)
  })

  it('opens a thread on a text, diagram, image or walkthrough item, and refuses a code item or a missing one', async () => {
    const { service } = setupService()
    await service.start()
    await service.setReviewPoints([
      {
        rank: 1,
        title: 'P',
        explanation: 'e',
        items: [
          { kind: 'code', title: 'One', file: 'a.ts', range: { start: 1, end: 1 }, note: 'n' },
          { kind: 'text', title: 'Why', markdown: 'Because.' },
          { kind: 'walkthrough', title: 'Run', steps: [{ text: 's', item: 0, lines: { start: 1, end: 1 } }] },
        ],
      },
    ])
    const [{ id: pointId }] = (await service.read())!.points
    const itemAnchor = { pointId, item: 1, title: 'Why' }
    const walkthroughAnchor = { pointId, item: 2, title: 'Run, step 1' }
    await service.user.comment({ anchor: itemAnchor, kind: 'live', text: 'Unclear' })
    const { review } = await service.user.comment({ anchor: walkthroughAnchor, kind: 'live', text: 'Why here?' })
    expect(review.threads).toEqual([
      expect.objectContaining({ anchor: itemAnchor, status: 'open' }),
      expect.objectContaining({ anchor: walkthroughAnchor, status: 'open' }),
    ])
    for (const anchor of [
      { pointId, item: 0, title: 'One' },
      { pointId, item: 3, title: 'Gone' },
      { pointId: 'nope', item: 1, title: 'Why' },
    ]) {
      await expect(service.user.comment({ anchor, kind: 'live', text: 'x' })).rejects.toBeInstanceOf(UnknownEntryError)
    }
    expect((await service.read())!.threads).toHaveLength(2)
  })

  it('refuses to check an unknown point', async () => {
    const { service } = setupService()
    await service.start()
    await expect(service.user.setReviewed('nope', true)).rejects.toBeInstanceOf(UnknownEntryError)
  })

  it('submits the batched comments together, the agent then sees them all', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId: first } = await service.user.comment({ anchor, kind: 'batched', text: 'x' })
    const { threadId: second } = await service.user.comment({ anchor, kind: 'batched', text: 'y' })
    const { batch } = await service.user.submitBatch()
    expect(batch.threadIds).toEqual([first, second])
    expect((await service.agentQueue()).awaiting.map(thread => thread.id)).toEqual([first, second])
  })

  it('refuses an empty batch', async () => {
    const { service } = setupService()
    await service.start()
    await expect(service.user.submitBatch()).rejects.toBeInstanceOf(EmptyBatchError)
  })

  it('reads the diff from the review base and files at HEAD', async () => {
    const { service } = setupService()
    await service.start()
    expect((await service.readDiff()).map(f => f.path)).toEqual(['a.ts', 'b.test.ts'])
    expect(await service.readFileAtHead('a.ts')).toBe('one\nTWO\nthree\n')
  })

  it('reads a file at the review base, and fails on a file the base lacks', async () => {
    const { service } = setupService()
    await service.start()
    expect(await service.readFileAtBase('a.ts')).toBe('one\ntwo\nthree\n')
    await expect(service.readFileAtBase('b.test.ts')).rejects.toThrow()
  })

  it('refuses to read a base file without a review', async () => {
    const { service } = setupService()
    await expect(service.readFileAtBase('a.ts')).rejects.toBeInstanceOf(ReviewNotFoundError)
  })

  it('lets the user resolve an answered question', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId } = await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    await service.agent.reply(threadId, 'because')
    await service.user.solve(threadId, 'ok')
    expect((await service.read())!.threads[0].status).toBe('solved')
  })
})

describe('review service following HEAD', () => {
  const lines = (...texts: string[]) => `${texts.join('\n')}\n`
  const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`)
  const code = (title: string, start: number, end: number) => ({ kind: 'code' as const, title, file: 'c.ts', range: { start, end }, note: 'n' })

  const withFile = async () => {
    const setup = setupService()
    setup.repo.commit({ 'c.ts': lines(...ten) })
    await setup.service.start()
    await setup.service.setReviewPoints([
      {
        rank: 1,
        title: 'P',
        explanation: 'e',
        items: [code('Top', 2, 2), code('Middle', 6, 7), { kind: 'walkthrough', title: 'Run', steps: [{ text: 's', item: 1, lines: { start: 6, end: 6 } }] }],
      },
    ])
    await setup.service.setTests([{ file: 'c.ts', range: { start: 9, end: 9 }, title: 'nine' }])
    const review = (await setup.service.read())!
    await setup.service.user.setReviewed(review.points[0].id, true)
    await setup.service.user.setVerdict(review.tests[0].id, 'ok')
    await setup.service.user.comment({ anchor: { file: 'c.ts', range: { start: 6, end: 6 }, snippet: 'line 6' }, kind: 'live', text: 'why?' })
    return setup
  }

  it('moves ranges below a commit, keeping their checks, and unchecks the items it changed', async () => {
    const { service, repo } = await withFile()
    const head = repo.commit({ 'c.ts': lines('line 1', 'new a', 'new b', 'LINE 2', ...ten.slice(2)) })
    const review = (await service.read())!
    expect(review.head).toBe(head)
    expect(review.points[0]).toMatchObject({
      items: [
        { title: 'Top', range: { start: 2, end: 4 } },
        { title: 'Middle', range: { start: 8, end: 9 } },
        { title: 'Run', steps: [{ lines: { start: 8, end: 8 } }] },
      ],
      reviewedItems: [1, 2],
      reviewed: false,
    })
    expect(review.tests[0]).toMatchObject({ range: { start: 11, end: 11 }, verdict: 'ok' })
    expect(review.threads[0].anchor).toMatchObject({ file: 'c.ts', range: { start: 8, end: 8 } })
  })

  it('shrinks a range whose lines a commit deleted to where they stood, resetting its test verdict', async () => {
    const { service, repo } = await withFile()
    repo.commit({ 'c.ts': lines(...ten.slice(0, 8), ten[9]) })
    expect((await service.read())!.tests[0]).toMatchObject({ range: { start: 8, end: 8 }, verdict: 'none' })
  })

  it('follows a renamed file', async () => {
    const { service, repo } = await withFile()
    repo.git('mv', 'c.ts', 'd.ts')
    repo.commit({})
    const review = (await service.read())!
    expect(review.points[0].items[1]).toMatchObject({ file: 'd.ts', range: { start: 6, end: 7 } })
    expect(review.points[0].reviewed).toBe(true)
    expect(review.tests[0]).toMatchObject({ file: 'd.ts', verdict: 'ok' })
  })

  it('moves the ranges before applying a write made after a commit', async () => {
    const { service, repo, store } = await withFile()
    repo.commit({ 'c.ts': lines('line 0', ...ten) })
    const [test] = (await store.load('feat/x'))!.tests
    expect(test.range).toEqual({ start: 9, end: 9 })
    const saved = await service.agent.updateTests([{ id: test.id, title: 'nine' }])
    expect(saved.tests[0]).toMatchObject({ range: { start: 10, end: 10 }, verdict: 'ok' })
  })
})

describe('review service activity', () => {
  it('records what the agent does and clears it, only on a branch with a review', async () => {
    const { service } = setupService()
    await service.activity.set('Reading a.ts')
    expect(await service.activity.read()).toBeUndefined()
    await service.start()
    await service.activity.set('Reading a.ts')
    expect(await service.activity.read()).toEqual({ text: 'Reading a.ts', at: '2026-11-28T10:00:00.000Z' })
    await service.activity.set()
    expect(await service.activity.read()).toBeUndefined()
  })
})
