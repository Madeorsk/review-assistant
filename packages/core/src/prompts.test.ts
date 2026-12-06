import { describe, expect, it } from 'vitest'
import { batchFixPrompt, reviewStartPrompt, wakeUpPrompt } from './prompts.ts'
import { aThread } from './testing/fixtures.ts'
import { setupService } from './testing/service-setup.ts'

const toolNames = new Set(setupService().tools.map(tool => tool.name))
const mentionedTools = (prompt: string) => prompt.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []

describe('agent prompts', () => {
  it('only mention tools that exist', () => {
    const thread = aThread()
    for (const prompt of [
      reviewStartPrompt(),
      wakeUpPrompt({ awaiting: [thread], readyToFix: [thread] }),
      batchFixPrompt({ id: 'b', threadIds: [thread.id], submittedAt: '2026-11-28T10:00:00.000Z', threads: [thread] }),
    ]) {
      for (const name of mentionedTools(prompt)) expect(toolNames).toContain(name)
    }
  })

  it('pass the overriding base to start_review', () => {
    expect(reviewStartPrompt('develop')).toContain('start_review with base "develop"')
    expect(reviewStartPrompt()).not.toContain('with base')
  })

  it('ask for test summaries of 10 words max and no code change during review start', () => {
    const prompt = reviewStartPrompt()
    expect(prompt).toContain('10 words max')
    expect(prompt).toContain('Do not change any code')
  })

  it('ask for small ordered chunks with notes, points in reading order, and every hunk covered', () => {
    const prompt = reviewStartPrompt()
    expect(prompt).toContain('one concern each')
    expect(prompt).toContain('reading order')
    expect(prompt).toContain('as small as possible, never a whole file')
    expect(prompt).toContain('ordered by the flow of the code')
    expect(prompt).toContain('a note explaining its role')
    expect(prompt).toContain('Every changed hunk must land in a review point or a non-critical file')
    expect(prompt).toContain('only when it adds to the title')
  })

  it('ask to teach the change, not summarize it', () => {
    const prompt = reviewStartPrompt()
    expect(prompt).toContain('understanding everything about this code')
    expect(prompt).toContain('teaches what changes, why, and how it works')
  })

  it('ask for a safe SVG diagram and walkthrough steps only when a flow is worth seeing', () => {
    const prompt = reviewStartPrompt()
    expect(prompt).toContain('flow worth seeing')
    expect(prompt).toContain('no script or event attributes')
    expect(prompt).toContain('an id on each node and edge')
    expect(prompt).toContain('Leave both out for a simple point')
  })

  it('name the threads awaiting the agent and the ones ready to fix', () => {
    const prompt = wakeUpPrompt({
      awaiting: [aThread({ id: 'q1' })],
      readyToFix: [aThread({ id: 'f1', applyNow: true })],
    })
    expect(prompt).toMatch(/Awaiting an answer:\n- q1 \(live, open\) on src\/auth\.ts:12-14, last user: "Why not use a clock\?"/)
    expect(prompt).toMatch(/Ready to fix:\n- f1 \(live, open, apply now\)/)
  })

  it('name the test a challenge thread is on', () => {
    const prompt = wakeUpPrompt({ awaiting: [aThread({ id: 'c1', anchor: { testId: 'test-1' } })], readyToFix: [] })
    expect(prompt).toContain('- c1 (live, open) on challenged test test-1')
    expect(prompt).toContain('challenged test questions the test itself')
  })

  it('require a commit per live fix and one per batch', () => {
    expect(wakeUpPrompt({ awaiting: [], readyToFix: [] })).toContain('commit it alone')
    const batch = batchFixPrompt({ id: 'b1', threadIds: ['t1', 't2'], submittedAt: '2026-11-28T10:00:00.000Z', threads: [aThread({ id: 't1' }), aThread({ id: 't2' })] })
    expect(batch).toContain('in one commit')
    expect(batch).toContain('- t1')
    expect(batch).toContain('- t2')
  })
})
