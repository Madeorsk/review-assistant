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
    points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', chunks: [{ title: 'Chunk title', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'Uppercases the value' }], reviewed: false }],
    tests: [{ id: 't1', file: 'src/a.test.ts', range: { start: 2, end: 2 }, title: 'uppercases two', verdict: 'ok' }],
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

    test(`lists ranked points, tests with verdicts, progress and collapsed non-critical files, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Text', text: 'points 0/1 · tests 1/1' })).toBeDefined()
      expect((await ui.find({ key: 'point:p1' }))?.text).toContain('☐ #1 Uppercase')
      expect((await ui.find({ key: 'test:t1' }))?.text).toContain('✓ uppercases two')
      expect(await ui.find({ text: 'README.md' })).toBeUndefined()

      await ui.press({ key: 'non-critical' })
      expect(await ui.find({ type: 'Text', text: 'README.md' })).toBeDefined()
      expect(await ui.find({ type: 'Button', text: 'README.md' })).toBeUndefined()
      await ui.unmount()
    })

    test(`shows a point with its chunks only, one at a time, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const chunks = [
        { title: 'Chunk title', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'Uppercases the value' },
        { title: 'Pin it', file: 'src/a.test.ts', range: { start: 2, end: 2 }, note: 'Pins it' },
      ]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'Two becomes TWO.', chunks, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect(await ui.find({ type: 'Text', text: 'Two becomes TWO.' })).toBeDefined()
      expect((await ui.find({ key: 'chunk:1' }))?.text).toContain('2/2 Pin it src/a.test.ts:2-2')
      expect(await ui.find({ key: 'line:2' })).toBeDefined()
      expect(await ui.find({ key: 'line:1' })).toBeUndefined()
      expect(await ui.find({ key: 'line:3' })).toBeUndefined()

      await ui.press({ key: 'next-chunk' })
      expect(await ui.find({ type: 'Code', text: /expect\(upper\("two"\)\)/ })).toBeDefined()
      expect(await ui.find({ type: 'Code', text: /^TWO$/ })).toBeUndefined()
      await ui.unmount()
    })

    test(`checks a focused point as reviewed, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect(await ui.find({ key: 'line:2' })).toBeDefined()
      await ui.press({ key: 'reviewed' })

      expect(saved(files).points[0].reviewed).toBe(true)
      expect(await ui.find({ type: 'Text', text: 'points 1/1 · tests 1/1' })).toBeDefined()
      await ui.unmount()
    })

    test(`checks the active chunk on its own, the point once all are, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const chunks = [
        { title: 'Upper', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'n' },
        { title: 'Pin it', file: 'src/a.test.ts', range: { start: 2, end: 2 }, note: 'n' },
      ]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', chunks, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      await ui.press({ key: 'chunk-reviewed' })
      expect(saved(files).points[0]).toMatchObject({ reviewedChunks: [0], reviewed: false })
      expect((await ui.find({ key: 'chunk:0' }))?.text).toContain('☑ 1/2 Upper')

      await ui.press({ key: 'next-chunk' })
      await ui.press({ key: 'chunk-reviewed' })
      expect(saved(files).points[0]).toMatchObject({ reviewedChunks: [0, 1], reviewed: true })
      await ui.unmount()
    })

    test(`toggles the OK verdict of a focused test, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'test:t1' })
      await ui.press({ key: 'verdict-ok' })

      expect(saved(files).tests[0].verdict).toBe('none')
      expect(await ui.find({ type: 'Text', text: 'points 0/1 · tests 0/1' })).toBeDefined()
      await ui.unmount()
    })

    test(`lists a point's walkthrough steps, a step showing its chunk with its lines selected, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const chunks = [
        { title: 'Chunk title', file: 'src/a.ts', range: { start: 1, end: 3 }, note: 'Uppercases the value' },
        { title: 'Chunk title', file: 'src/a.test.ts', range: { start: 1, end: 3 }, note: 'Pins it' },
      ]
      const steps = [
        { text: 'two becomes TWO', chunk: 0, lines: { start: 2, end: 2 } },
        { text: 'the test expects TWO', chunk: 1, lines: { start: 2, end: 3 } },
      ]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', chunks, steps, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect((await ui.find({ key: 'step:1' }))?.text).toContain('2. the test expects TWO')

      await ui.press({ key: 'step:1' })
      expect((await ui.find({ key: 'chunk:1' }))?.text).toContain('▾ ☐ 2/2 Chunk title src/a.test.ts:1-3')
      expect((await ui.find({ key: 'line:2' }))?.text).toContain('┃')
      expect((await ui.find({ key: 'line:3' }))?.text).toContain('▶')
      await ui.unmount()
    })

    test(`challenges a focused test in a thread on it, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'test:t1' })
      await ui.press({ key: 'challenge' })
      await ui.press({ key: 'composer:kind' })
      await ui.input({ key: 'composer:text', text: 'Passes with any casing.' })

      const { tests, threads } = saved(files)
      expect(tests[0].verdict).toBe('challenged')
      expect(threads[0]).toMatchObject({ anchor: { testId: 't1' }, kind: 'batched', messages: [{ text: 'Passes with any casing.' }] })
      expect((await ui.find({ key: 'challenge' }))?.text).toBe('⚑ Challenged')
      expect((await ui.find({ type: 'Text', text: /test: uppercases two/ }))?.text).toBeDefined()
      await ui.unmount()
    })

    test(`opens a live thread on the selected lines, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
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

      await ui.press({ key: 'point:p1' })
      await ui.press({ key: 'comment' })
      await ui.press({ key: 'composer:kind' })
      expect(await ui.find({ key: 'composer:apply-now' })).toBeUndefined()
      await ui.input({ key: 'composer:text', text: 'Later' })

      expect(saved(files).threads[0]).toMatchObject({ kind: 'batched', applyNow: false })
      await ui.unmount()
    })

    test(`validates a proposal, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread()] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect((await ui.find({ type: 'Text', text: /Lowercase it\./ }))?.text).toBeDefined()
      await ui.press({ key: 'thread:th1:validate' })
      expect(saved(files).threads[0].status).toBe('validated')
      await ui.unmount()
    })

    test(`counts the batched drafts and sends them on submit, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const draft = thread({ status: 'draft', messages: [{ id: 'm1', author: 'user', text: 'Why uppercase?', at: '2026-11-28T10:00:00.000Z' }] })
      files.set(REVIEW_PATH, review({ threads: [draft] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'submit-batch' }))?.text).toBe('Submit batch (1)')
      await ui.press({ key: 'submit-batch' })
      expect(saved(files).batches[0].threadIds).toEqual(['th1'])
      expect(saved(files).threads[0].status).toBe('open')
      await ui.unmount()
    })

    test(`shows a solved thread read-only with its snippet, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread({ status: 'solved' })] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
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
