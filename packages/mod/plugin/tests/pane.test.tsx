import { describe, expect, test } from 'claude-code/testing'
import { fakeRepo, REVIEW_PATH } from './support.ts'

const SURFACES = ['terminal', 'desktop'] as const

const PANE = {
  plugin: 'review-assistant',
  component: 'Pane',
  requestId: 'review-assistant',
  props: { title: 'Review', isFocused: true, bodyColumns: 120, placement: 'inline', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const UNFOCUSED = { ...PANE, props: { ...PANE.props, isFocused: false } } as const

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

const point = (items: unknown[], overrides: Record<string, unknown> = {}) => ({ id: 'p1', rank: 1, title: 'Uppercase', explanation: 'e', items, reviewed: false, ...overrides })

const judged = (verdict: string) => [{ id: 't1', file: 'src/a.test.ts', range: { start: 2, end: 2 }, title: 'uppercases two', verdict }]

describe('review pane', () => {
  for (const surface of SURFACES) {
    test(`hints at /code-review-start without a review, on ${surface}`, async ($, on) => {
      fakeRepo(on)
      const ui = await $.ui.mount({ ...PANE, surface })
      expect((await ui.find({ type: 'Text', text: /Run \/code-review-start/ }))?.text).toBeDefined()
      await ui.unmount()
    })

    test(`shrinks to five lines while it does not hold the keys: progress, current row and how to start, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...UNFOCUSED, surface })

      expect((await ui.findAll({ type: 'Text' })).map(found => found.text)).toEqual([
        'feat/x  points 0/1 · tests 1/1 · batch 0',
        '#1 Uppercase',
        '> [ ] 1. Item title',
        '  Uppercases the value',
        'Click here or press ctrl+x tab to review: the arrows move, Enter checks.',
      ])
      expect(await ui.find({ key: 'point:p1' })).toBeUndefined()
      await ui.unmount()
    })

    test(`asks for its full room once it takes the keys, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const opened: { id: string; rows?: number }[] = []
      on('ui.open', (_, e) => {
        opened.push(e)
        return { value: { isPlaced: true } }
      })
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 5 } }, surface })

      expect(opened).toEqual([expect.objectContaining({ id: 'review-assistant', rows: 40 })])
      await ui.unmount()
    })

    test(`draws no more list rows than its room holds, keeping the current one, so the arrows walk instead of scrolling, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const items = Array.from({ length: 10 }, (_, index) => code({ title: `Item ${index + 1}` }))
      files.set(REVIEW_PATH, review({ points: [point(items, { reviewedItems: [0, 1, 2, 3, 4, 5] })] }))
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 8 } }, surface })

      const rows = (await ui.findAll({ type: 'Button' })).filter(found => /^(point|item|test|files)/.test(found.key ?? ''))
      expect(rows.map(found => found.key)).toEqual(['item:p1:4', 'item:p1:5', 'item:p1:6', 'item:p1:7'])
      expect(await ui.find({ type: 'Text', text: 'Item 7' })).toBeDefined()
      await ui.unmount()
    })

    test(`lists points, items and tests beside a preview of the first unchecked item, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'point:p1' }))?.text).toBe('[ ] #1 Uppercase 0/1')
      expect((await ui.find({ key: 'item:p1:0' }))?.text).toBe('   [ ] 1. Item title')
      expect((await ui.find({ key: 'test:t1' }))?.text).toBe('[x] test: uppercases two')
      expect(await ui.find({ key: 'files' })).toBeUndefined()
      expect(await ui.find({ type: 'Text', text: 'Uppercases the value' })).toBeDefined()
      expect(await ui.find({ type: 'Code', text: /^TWO$/ })).toBeDefined()
      expect((await ui.find({ type: 'Text', text: /^enter:/ }))?.text).toBe('enter: toggle reviewed')
      await ui.unmount()
    })

    test(`ends the list with the changed files no point shows, listed in their preview, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([{ kind: 'text', title: 'Why', markdown: 'Because.' }], { reviewedItems: [0], reviewed: true })], nonCriticalFiles: [] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'files' }))?.text).toBe('  Other changed files (1)')
      await ui.press({ key: 'test:t1' })
      expect(await ui.find({ type: 'Text', text: 'src/a.ts · +1 -1 · not covered' })).toBeDefined()
      await ui.unmount()
    })

    test(`says the review is done once its last item is checked, with a toast summing it up, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread({ status: 'solved' })] }))
      const toasts: string[] = []
      on('ui.toast', (_, e) => {
        toasts.push(e.text)
        return { value: undefined }
      })
      const ui = await $.ui.mount({ ...PANE, surface })
      expect(await ui.find({ type: 'Text', text: '✓ Review done' })).toBeUndefined()

      await ui.press({ key: 'item:p1:0' })

      expect(await ui.find({ type: 'Text', text: '✓ Review done' })).toBeDefined()
      expect(toasts).toEqual(['Review done. points 1/1 reviewed, tests 1/1 judged, 1 threads solved.'])
      await ui.unmount()
    })

    test(`shows a review already done as done when it does not hold the keys, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code({ title: 'Item title', note: 'Uppercases the value' })], { reviewedItems: [0], reviewed: true })] }))
      const ui = await $.ui.mount({ ...UNFOCUSED, surface })

      const texts = (await ui.findAll({ type: 'Text' })).map(found => found.text)
      expect(texts[0]).toBe('✓ Review done')
      expect(texts.at(-1)).toBe('Review done. points 1/1 reviewed, tests 1/1 judged, 0 threads solved.')
      await ui.unmount()
    })

    test(`checks an item on Enter and moves to the next one left, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code(), code({ title: 'Pin it', file: 'src/a.test.ts', note: 'Pins it' })])] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'item:p1:0' })

      expect(saved(files).points[0]).toMatchObject({ reviewedItems: [0], reviewed: false })
      expect((await ui.find({ key: 'item:p1:0' }))?.text).toBe('   [x] 1. Upper')
      expect(await ui.find({ type: 'Text', text: 'Pins it' })).toBeDefined()
      expect(await ui.find({ type: 'Code', text: /expect\(upper\("two"\)\)/ })).toBeDefined()
      await ui.unmount()
    })

    test(`checks the point once its last item is, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'item:p1:0' })

      expect(saved(files).points[0]).toMatchObject({ reviewedItems: [0], reviewed: true })
      expect(await ui.find({ type: 'Text', text: 'points 1/1 · tests 1/1 · batch 0' })).toBeDefined()
      await ui.unmount()
    })

    test(`checks every item of a point on Enter on the point, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code(), { kind: 'text', title: 'Why', markdown: 'Callers expect capitals.' }])] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'point:p1' })

      expect(saved(files).points[0]).toMatchObject({ reviewedItems: [0, 1], reviewed: true })
      expect((await ui.find({ key: 'point:p1' }))?.text).toBe('[x] #1 Uppercase 2/2')
      await ui.unmount()
    })

    test(`toggles the OK verdict of a test on Enter, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'test:t1' })

      expect(saved(files).tests[0].verdict).toBe('none')
      expect(await ui.find({ type: 'Text', text: 'points 0/1 · tests 0/1 · batch 0' })).toBeDefined()
      await ui.unmount()
    })

    test(`previews text, diagram and image items in a short text form, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const items = [
        { kind: 'text', title: 'Why', markdown: 'Callers expect capitals.' },
        { kind: 'diagram', title: 'Flow', svg: '<svg/>', note: 'a calls b' },
        { kind: 'image', title: 'Screen', path: 'docs/screen.png' },
      ]
      files.set(REVIEW_PATH, review({ points: [point(items)] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Markdown', text: 'Callers expect capitals.' })).toBeDefined()
      expect(await ui.find({ key: 'comment' })).toBeUndefined()
      await ui.press({ key: 'item:p1:0' })
      expect(await ui.find({ type: 'Text', text: 'a calls b' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: 'Diagram: open the web view to see it.' })).toBeDefined()
      await ui.press({ key: 'item:p1:1' })
      expect(await ui.find({ type: 'Text', text: 'Image docs/screen.png: open the web view to see it.' })).toBeDefined()
      await ui.unmount()
    })

    test(`lists a walkthrough's steps, a step previewing its code item with its lines marked, on ${surface}`, async ($, on) => {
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
      files.set(REVIEW_PATH, review({ points: [point(items)] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'step:p1:0:1' }))?.text).toBe('        2) the test expects TWO')
      expect(await ui.find({ type: 'Text', text: '2) the test expects TWO' })).toBeDefined()

      await ui.press({ key: 'step:p1:0:0' })

      expect(await ui.find({ type: 'Text', text: 'One run · step 2/2' })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^ {5}1 $/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^┃ {4}2 $/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /^┃ {4}3 $/ })).toBeDefined()
      await ui.unmount()
    })

    test(`opens a live thread on the previewed item, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'comment' })
      expect(await ui.find({ type: 'Text', text: 'Comment on src/a.ts:2-2' })).toBeDefined()
      await ui.input({ key: 'composer:text', text: 'Why uppercase?' })

      const [opened] = saved(files).threads
      expect(opened).toMatchObject({ kind: 'live', status: 'open', anchor: { file: 'src/a.ts', range: { start: 2, end: 2 }, snippet: 'TWO' } })
      expect(opened.messages[0]).toMatchObject({ author: 'user', text: 'Why uppercase?' })
      expect(await ui.find({ key: 'composer:text' })).toBeUndefined()
      expect((await ui.find({ key: `thread:${opened.id}` }))?.text).toBe('        ( ) Why uppercase?')
      await ui.unmount()
    })

    test(`opens a batched thread when the composer is switched, and closes it on cancel, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review())
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'comment' })
      await ui.press({ key: 'composer:cancel' })
      expect(await ui.find({ key: 'composer:text' })).toBeUndefined()

      await ui.press({ key: 'comment' })
      await ui.press({ key: 'composer:kind' })
      expect(await ui.find({ key: 'composer:apply-now' })).toBeUndefined()
      await ui.input({ key: 'composer:text', text: 'Later' })

      expect(saved(files).threads[0]).toMatchObject({ kind: 'batched', applyNow: false })
      await ui.unmount()
    })

    test(`challenges a test left to judge, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code()], { reviewedItems: [0], reviewed: true })], tests: judged('none') }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Code', text: /expect\(upper\("two"\)\)/ })).toBeDefined()
      await ui.press({ key: 'comment' })
      await ui.press({ key: 'composer:kind' })
      await ui.input({ key: 'composer:text', text: 'Passes with any casing.' })

      const { tests, threads } = saved(files)
      expect(tests[0].verdict).toBe('challenged')
      expect(threads[0]).toMatchObject({ anchor: { testId: 't1' }, kind: 'batched', messages: [{ text: 'Passes with any casing.' }] })
      expect((await ui.find({ key: 'test:t1' }))?.text).toBe('[!] test: uppercases two')
      await ui.unmount()
    })

    test(`shows a thread under its item, previews it and validates its proposal, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code()], { reviewedItems: [0], reviewed: true })], threads: [thread()] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'thread:th1' }))?.text).toBe('        ( ) Why uppercase?')
      await ui.press({ key: 'item:p1:0' })
      expect(await ui.find({ type: 'Text', text: /^agent:$/ })).toBeDefined()
      expect(await ui.find({ type: 'Markdown', text: 'Lowercase it.' })).toBeDefined()
      expect((await ui.find({ type: 'Text', text: /^enter:/ }))?.text).toBe('enter: reply')

      expect(await ui.find({ type: 'Text', text: /^Claude is/ })).toBeUndefined()

      await ui.press({ key: 'validate' })
      expect(saved(files).threads[0].status).toBe('validated')
      expect(await ui.find({ type: 'Text', text: 'Claude is applying the fix...' })).toBeDefined()
      await ui.unmount()
    })

    test(`replies to a thread on Enter, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ threads: [thread({ status: 'open' })] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'thread:th1' })
      await ui.input({ key: 'reply:text', text: 'Thanks' })

      expect(saved(files).threads[0].messages.at(-1)).toMatchObject({ author: 'user', text: 'Thanks' })
      expect(await ui.find({ key: 'reply:text' })).toBeUndefined()
      await ui.unmount()
    })

    test(`resolves a thread, which then reads as resolved in the list, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      files.set(REVIEW_PATH, review({ points: [point([code()], { reviewedItems: [0], reviewed: true })], threads: [thread({ status: 'open' })] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      await ui.press({ key: 'item:p1:0' })
      await ui.press({ key: 'solve' })

      expect(saved(files).threads[0].status).toBe('solved')
      expect((await ui.find({ key: 'thread:th1' }))?.text).toBe('        (x) Why uppercase?')
      await ui.unmount()
    })

    test(`counts the batched drafts and sends them on submit, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const draft = thread({ status: 'draft', messages: [{ id: 'm1', author: 'user', text: 'Why uppercase?', at: '2026-11-28T10:00:00.000Z' }] })
      files.set(REVIEW_PATH, review({ threads: [draft] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.find({ key: 'submit-batch' }))?.text).toBe('submit batch (1)')
      await ui.press({ key: 'submit-batch' })
      expect(saved(files).batches[0].threadIds).toEqual(['th1'])
      expect(saved(files).threads[0].status).toBe('open')
      await ui.unmount()
    })

    test(`draws Markdown block by block, a block too tall for the pane as plain text, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const tall = Array.from({ length: 80 }, (_, index) => `- point ${index + 1}`).join('\n')
      const markdown = `## Why\n\nCallers expect **capitals**.\n\n${tall}`
      files.set(REVIEW_PATH, review({ points: [point([{ kind: 'text', title: 'Why', markdown }])] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect((await ui.findAll({ type: 'Markdown' })).map(found => found.text)).toEqual(['## Why', 'Callers expect **capitals**.'])
      expect(await ui.find({ type: 'Text', text: /^- point 1$/ })).toBeDefined()
      await ui.unmount()
    })

    test(`scrolls a preview taller than the pane, on ${surface}`, async ($, on) => {
      const files = fakeRepo(on)
      const markdown = Array.from({ length: 300 }, (_, index) => `l${index + 1}`).join('\n\n')
      files.set(REVIEW_PATH, review({ points: [point([{ kind: 'text', title: 'Why', markdown }])] }))
      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Markdown', text: /^l1$/ })).toBeDefined()
      expect(await ui.find({ type: 'Markdown', text: /^l300$/ })).toBeUndefined()

      await ui.press({ key: 'preview-down' })
      expect(await ui.find({ type: 'Markdown', text: /^l1$/ })).toBeUndefined()

      await ui.press({ key: 'preview-up' })
      expect(await ui.find({ type: 'Markdown', text: /^l1$/ })).toBeDefined()
      await ui.unmount()
    })
  }
})
