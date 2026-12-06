import { describe, expect, it } from 'vitest'
import { EmptyBatchError } from './batch.ts'
import { UnknownEntryError } from './review.ts'
import { setupService } from './testing/service-setup.ts'
import { ThreadTransitionError } from './thread.ts'

const anchor = { file: 'a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' }

describe('review service user actions', () => {
  it('opens a thread on a line range', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId, review } = await service.user.comment({ anchor, kind: 'batched', text: 'rename' })
    expect(review.threads).toEqual([
      expect.objectContaining({ id: threadId, anchor, kind: 'batched', status: 'open', messages: [expect.objectContaining({ author: 'user', text: 'rename' })] }),
    ])
  })

  it('refuses apply now on a batched comment', async () => {
    const { service } = setupService()
    await service.start()
    await expect(service.user.comment({ anchor, kind: 'batched', applyNow: true, text: 'x' })).rejects.toBeInstanceOf(ThreadTransitionError)
  })

  it('toggles the reviewed check of a test', async () => {
    const { service } = setupService()
    await service.start()
    await service.setTests([{ file: 'b.test.ts', range: { start: 1, end: 1 }, title: 'works' }])
    const [{ id }] = (await service.read())!.tests
    await service.user.setReviewed({ kind: 'test', id }, true)
    expect((await service.read())!.tests[0].reviewed).toBe(true)
  })

  it('refuses to check an unknown entry', async () => {
    const { service } = setupService()
    await service.start()
    await expect(service.user.setReviewed({ kind: 'point', id: 'nope' }, true)).rejects.toBeInstanceOf(UnknownEntryError)
  })

  it('submits a batch of validated batched threads', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId } = await service.user.comment({ anchor, kind: 'batched', text: 'x' })
    await service.agent.propose(threadId, 'p')
    await service.user.validate(threadId)
    const { batch } = await service.user.submitBatch()
    expect(batch.threadIds).toEqual([threadId])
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

  it('lets the user resolve an answered question', async () => {
    const { service } = setupService()
    await service.start()
    const { threadId } = await service.user.comment({ anchor, kind: 'live', text: 'why?' })
    await service.agent.reply(threadId, 'because')
    await service.user.solve(threadId, 'ok')
    expect((await service.read())!.threads[0].status).toBe('solved')
  })
})
