import { describe, expect, mock, test } from 'claude-code/testing'
import { capturePrompts, fakeRepo, REVIEW_PATH, startSession } from './support.ts'

const run = (args: string) =>
  ({ command: 'code-review-start', args, origin: { kind: 'composer' }, presentation: { layout: 'main', columns: 120 } }) as never

describe('/code-review-start', () => {
  test('is registered on session start with a base hint', async ($, on) => {
    const { commands } = await startSession($, on)
    expect(commands).toContainEqual(expect.objectContaining({ name: 'code-review-start', argumentHint: '[base]' }))
  })

  test('opens the review pane with room to grow while it holds the keys', async ($, on) => {
    capturePrompts(on)
    const clock = mock.clock(on)
    const { opened } = await startSession($, on)

    await $.command.run(run(''))
    await clock.settle()

    expect(opened).toContainEqual(expect.objectContaining({ id: 'review-assistant', focus: true, rows: 40 }))
  })

  test('starts a turn with the review-start prompt', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    await startSession($, on)

    const result = await $.command.run(run(''))
    await clock.settle()

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toBe('Build the review of this branch: call start_review and follow the instructions it returns.')
    expect(result.text).toBe('Building the review of this branch.')
  })

  test('passes the base argument on', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    await startSession($, on)

    const result = await $.command.run(run(' develop '))
    await clock.settle()

    expect(prompts[0]).toContain('start_review with base "develop"')
    expect(result.text).toBe('Building the review against develop.')
  })
})

describe('/code-review-open', () => {
  const open = { command: 'code-review-open', args: '', origin: { kind: 'composer' }, presentation: { layout: 'main', columns: 120 } } as never
  const review = JSON.stringify({ branch: 'feat/x', base: 'base123', head: 'head456', points: [], tests: [], nonCriticalFiles: [], threads: [], batches: [], revision: 1 })

  test('opens the pane on the saved review, starting no turn', async ($, on) => {
    const prompts = capturePrompts(on)
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    const { commands, opened } = await startSession($, on)
    files.set(REVIEW_PATH, review)

    const result = await $.command.run(open)
    await clock.settle()

    expect(commands).toContainEqual(expect.objectContaining({ name: 'code-review-open' }))
    expect(opened).toContainEqual(expect.objectContaining({ id: 'review-assistant', focus: true }))
    expect(prompts).toEqual([])
    expect(result.text).toBe('Opened the review of this branch.')
  })

  test('points to /code-review-start when the branch has no review, leaving the pane closed', async ($, on) => {
    fakeRepo(on)
    const { opened } = await startSession($, on)

    const result = await $.command.run(open)

    expect(opened).toEqual([])
    expect(result.text).toBe('No review for this branch. Run /code-review-start to build one.')
  })
})
