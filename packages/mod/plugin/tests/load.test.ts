import { expect, test } from 'claude-code/testing'

test('the mod loads and lets the session start', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const started = await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  expect(started).toMatchObject({ cwd: '/repo' })
})
