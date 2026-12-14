import { describe, expect, it } from 'vitest'
import { InvalidReviewError } from './review.ts'
import { createReviewStore, historyPath, reviewPath, rootedStorage, ReviewNotFoundError, RevisionConflictError } from './store.ts'
import { aReview } from './testing/fixtures.ts'
import { createMemoryStorage } from './testing/memory-storage.ts'

describe('review store', () => {
  it('reads a missing review as no review', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    expect(await store.load('feat/login')).toBeUndefined()
  })

  it('saves a new review and loads it back', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    await store.save(aReview())
    expect(await store.load('feat/login')).toEqual(aReview({ revision: 1 }))
  })

  it('stores one JSON file per branch under .claude/code-review', async () => {
    const { storage, files } = createMemoryStorage()
    await createReviewStore(storage).save(aReview({ branch: 'feat/login' }))
    expect(reviewPath('feat/login')).toBe('.claude/code-review/feat/login.json')
    expect(JSON.parse(files.get(reviewPath('feat/login'))!).branch).toBe('feat/login')
  })

  it('refuses to save a stale copy over a newer one', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    const first = await store.save(aReview())
    await store.save({ ...first, base: 'newer' })
    await expect(store.save({ ...first, base: 'stale' })).rejects.toBeInstanceOf(RevisionConflictError)
    expect((await store.load('feat/login'))?.base).toBe('newer')
  })

  it.each([
    ['the last 10 by default', undefined, [16, 17, 18, 19, 20, 21, 22, 23, 24, 25]],
    ['the last historySize of them', async () => 3, [23, 24, 25]],
    ['none at a historySize of 0', async () => 0, []],
  ])('keeps the versions each save replaces: %s', async (_, historySize, revisions) => {
    const store = createReviewStore(createMemoryStorage().storage, { historySize })
    let review = await store.save(aReview())
    for (let save = 0; save < 25; save++) review = await store.save(review)
    expect((await store.loadHistory('feat/login')).map(version => version.revision)).toEqual(revisions)
  })

  it('reads an unreadable history as empty', async () => {
    const { storage, files } = createMemoryStorage()
    files.set(historyPath('feat/login'), 'not json')
    expect(await createReviewStore(storage).loadHistory('feat/login')).toEqual([])
  })

  it('updates the latest review', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    await store.save(aReview())
    const updated = await store.update('feat/login', review => ({ ...review, head: 'fff999' }))
    expect(updated.head).toBe('fff999')
    expect((await store.load('feat/login'))?.head).toBe('fff999')
  })

  it('keeps a concurrent writer change by retrying on fresh data', async () => {
    const { storage } = createMemoryStorage()
    const mine = createReviewStore(storage)
    const other = createReviewStore(storage)
    await mine.save(aReview())
    let interfered = false
    await mine.update('feat/login', async review => {
      if (!interfered) {
        interfered = true
        await other.update('feat/login', r => ({ ...r, base: 'from-other' }))
      }
      return { ...review, head: 'from-mine' }
    })
    const saved = await mine.load('feat/login')
    expect(saved?.base).toBe('from-other')
    expect(saved?.head).toBe('from-mine')
  })

  it('fails to update a branch without a review', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    await expect(store.update('nope', r => r)).rejects.toBeInstanceOf(ReviewNotFoundError)
  })

  it('rejects a review file that is not JSON', async () => {
    const store = createReviewStore(createMemoryStorage({ [reviewPath('feat/login')]: '{oops' }).storage)
    await expect(store.load('feat/login')).rejects.toBeInstanceOf(InvalidReviewError)
  })

  it('refuses to save an invalid review', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    await expect(store.save({ ...aReview(), branch: '' })).rejects.toBeInstanceOf(InvalidReviewError)
  })

  it('reports when the review file last changed', async () => {
    const store = createReviewStore(createMemoryStorage().storage)
    expect(await store.changedAt('feat/login')).toBeUndefined()
    await store.save(aReview())
    const first = await store.changedAt('feat/login')
    await store.update('feat/login', r => r)
    expect(await store.changedAt('feat/login')).toBeGreaterThan(first!)
  })
})

describe('rootedStorage', () => {
  it('resolves relative paths against the root, once', async () => {
    const { storage, files } = createMemoryStorage()
    let calls = 0
    const rooted = rootedStorage(storage, async () => {
      calls++
      return '/repo'
    })
    await rooted.write('.claude/a.json', 'x')
    expect(await rooted.read('.claude/a.json')).toBe('x')
    expect(await rooted.stat('.claude/a.json')).toBeDefined()
    expect([...files.keys()]).toEqual(['/repo/.claude/a.json'])
    expect(calls).toBe(1)
  })

  it('passes absolute paths through', async () => {
    const { storage, files } = createMemoryStorage()
    await rootedStorage(storage, async () => '/repo').write('/elsewhere/a.json', 'x')
    expect([...files.keys()]).toEqual(['/elsewhere/a.json'])
  })
})
