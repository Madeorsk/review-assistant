import { describe, expect, mock, test } from 'claude-code/testing'
import { capturePrompts, startSession } from './support.ts'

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
