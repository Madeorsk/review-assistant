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

const code = (overrides: Record<string, unknown> = {}) => ({ kind: 'code', title: 'Upper', file: 'src/a.ts', range: { start: 2, end: 2 }, note: 'n', ...overrides })

const review = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    branch: 'feat/x',
    base: 'base123',
    head: 'head456',
    points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items: [code({ title: 'Item title', note: 'Uppercases the value' })], reviewed: false }],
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

    test(`shows a point with its code items only, one at a time, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const items = [code({ note: 'Uppercases the value' }), code({ title: 'Pin it', file: 'src/a.test.ts', note: 'Pins it' })]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'Two becomes TWO.', items, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect(await ui.find({ type: 'Text', text: 'Two becomes TWO.' })).toBeDefined()
      expect((await ui.find({ key: 'item:1' }))?.text).toContain('2/2 Pin it src/a.test.ts:2-2')
      expect(await ui.find({ key: 'line:2' })).toBeDefined()
      expect(await ui.find({ key: 'line:1' })).toBeUndefined()
      expect(await ui.find({ key: 'line:3' })).toBeUndefined()
      expect(await ui.find({ key: 'previous-item' })).toBeUndefined()

      await ui.press({ key: 'next-item' })
      expect(await ui.find({ type: 'Code', text: /expect\(upper\("two"\)\)/ })).toBeDefined()
      expect(await ui.find({ type: 'Code', text: /^TWO$/ })).toBeUndefined()
      expect(await ui.find({ key: 'next-item' })).toBeUndefined()
      await ui.unmount()
    })

    test(`shows text, diagram and image items in a short text form, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const items = [
        { kind: 'text', title: 'Why', markdown: 'Callers expect capitals.' },
        { kind: 'diagram', title: 'Flow', svg: '<svg/>', note: 'a calls b' },
        { kind: 'image', title: 'Screen', path: 'docs/screen.png' },
      ]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect(await ui.find({ type: 'Text', text: 'Callers expect capitals.' })).toBeDefined()
      expect(await ui.find({ key: 'comment' })).toBeUndefined()
      await ui.press({ key: 'item:1' })
      expect(await ui.find({ type: 'Text', text: 'a calls b' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Diagram: open the web view/ })).toBeDefined()
      await ui.press({ key: 'item:2' })
      expect((await ui.find({ key: 'item:2' }))?.text).toContain('3/3 Screen docs/screen.png')
      expect(await ui.find({ type: 'Text', text: /Image docs\/screen.png/ })).toBeDefined()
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

    test(`checks the active item on its own, the point once all are, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const items = [code(), { kind: 'text', title: 'Why', markdown: 'Callers expect capitals.' }]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      await ui.press({ key: 'item-reviewed' })
      expect(saved(files).points[0]).toMatchObject({ reviewedItems: [0], reviewed: false })
      expect((await ui.find({ key: 'item:0' }))?.text).toContain('☑ 1/2 Upper')

      await ui.press({ key: 'next-item' })
      await ui.press({ key: 'item-reviewed' })
      expect(saved(files).points[0]).toMatchObject({ reviewedItems: [0, 1], reviewed: true })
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

    test(`lists a walkthrough item's steps, a step showing its code item with its lines selected, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const steps = [
        { text: 'two becomes TWO', item: 1, lines: { start: 2, end: 2 } },
        { text: 'the test expects TWO', item: 2, lines: { start: 2, end: 3 } },
      ]
      const items = [
        { kind: 'walkthrough', title: 'One run', steps },
        code({ title: 'Upper', range: { start: 1, end: 3 } }),
        code({ title: 'Pin it', file: 'src/a.test.ts', range: { start: 1, end: 3 } }),
      ]
      files.set(REVIEW_PATH, review({ points: [{ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items, reviewed: false }] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect((await ui.find({ key: 'step:1' }))?.text).toContain('2. the test expects TWO')

      await ui.press({ key: 'step:1' })
      expect((await ui.find({ key: 'item:2' }))?.text).toContain('▾ ☐ 3/3 Pin it src/a.test.ts:1-3')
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

    test(`folds a solved thread into one read-only line, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread({ status: 'solved' })] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })
      expect(await ui.find({ type: 'Text', text: '✓ Resolved · src/a.ts:2-2 · Why uppercase?' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Lowercase it\./ })).toBeUndefined()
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
