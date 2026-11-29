import { describe, expect, test } from 'claude-code/testing'
import { fakeRepo, REVIEW_PATH } from './support.ts'

const SURFACES = ['terminal', 'desktop'] as const

const PANE = {
  plugin: 'review-assistant',
  component: 'Pane',
  requestId: 'review-assistant',
  props: { title: 'Review', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const thread = (overrides: Record<string, unknown> = {}) => ({
  id: 'th1',
  anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' },
  kind: 'batched',
  status: 'proposed',
  applyNow: false,
  autoApplied: false,
  messages: [
    { id: 'm1', author: 'user', text: 'Why uppercase?', at: '2026-11-28T10:00:00.000Z' },
    { id: 'm2', author: 'agent', text: 'Lowercase it.', at: '2026-11-28T10:01:00.000Z' },
  ],
  ...overrides,
})

const review = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    branch: 'feat/x',
    base: 'base123',
    head: 'head456',
    criticalParts: [{ id: 'p1', file: 'src/a.ts', range: { start: 2, end: 2 }, rank: 1, reason: 'Uppercases the value', reviewed: false }],
    tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 2, end: 2 }, title: 'uppercases two', reviewed: true }],
    nonCriticalFiles: ['README.md'],
    threads: [],
    batches: [],
    revision: 1,
    ...overrides,
  })

const saved = (files: Map<string, string>) => JSON.parse(files.get(REVIEW_PATH)!)

describe('review pane', () => {
  for (const surface of SURFACES) {
    test(`hints at /code-review-start without a review, on ${surface}`, async ($, on) => {
      fakeRepo(on)
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: /Run \/code-review-start/ }))?.text).toBeDefined()
      await ui.unmount()
    })

    test(`lists ranked parts, tests, progress and collapsed non-critical files, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Text', text: 'parts 0/1 · tests 1/1' })).toBeDefined()
      expect((await ui.find({ key: 'part:p1' }))?.text).toContain('☐ #1 src/a.ts:2-2')
      expect((await ui.find({ key: 'test:t1' }))?.text).toContain('☑ uppercases two')
      expect(await ui.find({ key: 'file:README.md' })).toBeUndefined()

      await ui.press({ key: 'non-critical' })
      expect(await ui.find({ key: 'file:README.md' })).toBeDefined()
      await ui.unmount()
    })

    test(`links to the web UI when its server runs, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: /127\.0\.0\.1/ })).toBeUndefined()
      await ui.unmount()

      files.set('/repo/.claude/code-review/web.json', JSON.stringify({ url: 'http://127.0.0.1:7357/', pid: 1 }))
      const withServer = await $.ui.mount({ ...PANE, surface })
      expect(await withServer.find({ type: 'Text', text: 'http://127.0.0.1:7357/' })).toBeDefined()
      if (surface === 'terminal') expect(await withServer.find({ type: 'Link', text: 'Open in browser' })).toBeDefined()
      await withServer.unmount()
    })

    test(`checks a focused part as reviewed, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'part:p1' })
      expect(await ui.find({ key: 'line:2' })).toBeDefined()
      await ui.press({ key: 'reviewed' })

      expect(saved(files).criticalParts[0].reviewed).toBe(true)
      expect(await ui.find({ type: 'Text', text: 'parts 1/1 · tests 1/1' })).toBeDefined()
      await ui.unmount()
    })

    test(`opens a live thread on the selected lines, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'part:p1' })
      await ui.press({ key: 'line:2' })
      await ui.press({ key: 'comment' })
      await ui.input({ key: 'composer:text', text: 'Why uppercase?' })

      const [opened] = saved(files).threads
      expect(opened).toMatchObject({ kind: 'live', status: 'open', anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' } })
      expect(opened.messages[0]).toMatchObject({ author: 'user', text: 'Why uppercase?' })
      expect(await ui.find({ key: 'composer:text' })).toBeUndefined()
      await ui.unmount()
    })

    test(`opens a batched thread when the composer is switched, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'part:p1' })
      await ui.press({ key: 'comment' })
      await ui.press({ key: 'composer:kind' })
      expect(await ui.find({ key: 'composer:apply-now' })).toBeUndefined()
      await ui.input({ key: 'composer:text', text: 'Later' })

      expect(saved(files).threads[0]).toMatchObject({ kind: 'batched', applyNow: false })
      await ui.unmount()
    })

    test(`validates a proposal and submits the batch, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread()] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'part:p1' })
      expect((await ui.find({ type: 'Text', text: /Lowercase it\./ }))?.text).toBeDefined()
      await ui.press({ key: 'thread:th1:validate' })
      expect(saved(files).threads[0].status).toBe('validated')

      expect((await ui.find({ key: 'submit-batch' }))?.text).toBe('Submit batch (1)')
      await ui.press({ key: 'submit-batch' })
      expect(saved(files).batches[0].threadIds).toEqual(['th1'])
      await ui.unmount()
    })

    test(`shows a solved thread read-only with its snippet, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread({ status: 'solved' })] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'part:p1' })
      expect(await ui.find({ type: 'Text', text: 'TWO' })).toBeDefined()
      expect(await ui.find({ key: 'thread:th1:reply' })).toBeUndefined()
      expect(await ui.find({ key: 'thread:th1:solve' })).toBeUndefined()
      await ui.unmount()
    })

    test(`shows an unchanged related test from the file at HEAD, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'test:t1' })

      expect(await ui.find({ key: 'line:2' })).toBeDefined()
      await ui.unmount()
    })
  }
})
