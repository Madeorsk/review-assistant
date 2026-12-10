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

  it('opens a thread on a text, diagram or image item, and refuses a code item or a missing one', async () => {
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
        ],
      },
    ])
    const [{ id: pointId }] = (await service.read())!.points
    const itemAnchor = { pointId, item: 1, title: 'Why' }
    const { review } = await service.user.comment({ anchor: itemAnchor, kind: 'live', text: 'Unclear' })
    expect(review.threads).toEqual([expect.objectContaining({ anchor: itemAnchor, status: 'open' })])
    for (const anchor of [
      { pointId, item: 0, title: 'One' },
      { pointId, item: 2, title: 'Gone' },
      { pointId: 'nope', item: 1, title: 'Why' },
    ]) {
      await expect(service.user.comment({ anchor, kind: 'live', text: 'x' })).rejects.toBeInstanceOf(UnknownEntryError)
    }
    expect((await service.read())!.threads).toHaveLength(1)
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
