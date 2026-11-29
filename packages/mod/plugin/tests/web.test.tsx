import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { fakeRepo, REVIEW_PATH, startSession } from './support.ts'

const PANE = {
  plugin: 'review-assistant',
  component: 'Pane',
  requestId: 'review-assistant',
  props: { title: 'Review', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const run = { command: 'code-review-web', args: '', origin: { kind: 'composer' }, presentation: { layout: 'main', columns: 120 } } as never

const REVIEW = JSON.stringify({
  branch: 'feat/x',
  base: 'base123',
  head: 'head456',
  criticalParts: [],
  tests: [],
  nonCriticalFiles: [],
  threads: [],
  batches: [],
  revision: 1,
})

/** Answers `$.process.spawn` with a server that prints `output`, then runs until `stop()` when `printsUrl`. */
const fakeServer = (on: On, output: { stdout?: string; stderr?: string }) => {
  const spawned: (readonly string[])[] = []
  let stop = () => {}
  const stopped = new Promise<void>(resolve => (stop = resolve))
  on('process.spawn', async function* (_: unknown, e: { argv: readonly string[] }) {
    spawned.push(e.argv)
    if (output.stderr) yield { stream: 'stderr' as const, text: output.stderr }
    if (output.stdout) {
      yield { stream: 'stdout' as const, text: output.stdout }
      await stopped
    }
    return { value: { code: output.stdout ? 0 : 1, signal: null } }
  } as never)
  return { spawned, stop: () => stop() }
}

describe('/code-review-web', () => {
  test('is registered on session start', async ($, on) => {
    const { commands } = await startSession($, on)
    expect(commands).toContainEqual(expect.objectContaining({ name: 'code-review-web' }))
  })

  test('starts the bundled server and answers its URL', async ($, on) => {
    const server = fakeServer(on, { stdout: 'http://127.0.0.1:7357/\n' })
    const clock = mock.clock(on)
    await startSession($, on)

    const result = await $.command.run(run)

    expect(result.text).toBe('Review web UI: http://127.0.0.1:7357/')
    expect(server.spawned).toHaveLength(1)
    expect(server.spawned[0][0]).toBe('node')
    expect(server.spawned[0][1]).toMatch(/\/server\/index\.js$/)
    server.stop()
    await clock.settle()
  })

  test('reuses the running server', async ($, on) => {
    const server = fakeServer(on, { stdout: 'http://127.0.0.1:7357/\n' })
    const clock = mock.clock(on)
    await startSession($, on)

    await $.command.run(run)
    const again = await $.command.run(run)

    expect(again.text).toBe('Review web UI: http://127.0.0.1:7357/')
    expect(server.spawned).toHaveLength(1)
    server.stop()
    await clock.settle()
  })

  test('says when the server fails to start', async ($, on) => {
    fakeServer(on, { stderr: 'node: not found\n' })
    mock.clock(on)
    await startSession($, on)

    const result = await $.command.run(run)

    expect(result.text).toBe('The web UI failed to start: node: not found')
  })

  test('links the web UI in the pane while the server runs, and clears it when it stops', async ($, on) => {
    const server = fakeServer(on, { stdout: 'http://127.0.0.1:7357/\n' })
    const clock = mock.clock(on)
    const files = fakeRepo(on)
    files.set(REVIEW_PATH, REVIEW)
    await startSession($, on)
    await $.command.run(run)

    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Link', text: 'Open in browser' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'http://127.0.0.1:7357/' })).toBeDefined()

    server.stop()
    await clock.settle()
    expect(await ui.find({ type: 'Text', text: 'http://127.0.0.1:7357/' })).toBeUndefined()
    await ui.unmount()
  })
})
