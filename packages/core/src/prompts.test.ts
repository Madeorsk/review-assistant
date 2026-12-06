import { describe, expect, it } from 'vitest'
import { batchFixPrompt, queueInstructions, reviewInstructions, reviewStartPrompt, wakeUpPrompt } from './prompts.ts'
import { aThread } from './testing/fixtures.ts'
import { setupService } from './testing/service-setup.ts'

const toolNames = new Set(setupService().tools.map(tool => tool.name))
const mentionedTools = (prompt: string) => prompt.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []
const batch = { id: 'b1', threadIds: ['t1', 't2'], submittedAt: '2026-11-28T10:00:00.000Z', threads: [aThread({ id: 't1' }), aThread({ id: 't2' })] }

describe('agent prompts', () => {
  it('only mention tools that exist', () => {
    const thread = aThread()
    for (const prompt of [
      reviewStartPrompt(),
      reviewInstructions,
      queueInstructions,
      wakeUpPrompt({ awaiting: [thread], readyToFix: [thread] }),
      batchFixPrompt(batch),
    ]) {
      for (const name of mentionedTools(prompt)) expect(toolNames).toContain(name)
    }
  })

  it('show one readable line, leaving the instructions to the tools', () => {
    for (const prompt of [reviewStartPrompt('develop'), wakeUpPrompt({ awaiting: [aThread()], readyToFix: [] }), batchFixPrompt(batch)]) {
      expect(prompt).not.toContain('\n')
      expect(prompt.length).toBeLessThan(140)
    }
  })

  it('start a review through start_review, passing the overriding base', () => {
    expect(reviewStartPrompt()).toBe('Build the review of this branch: call start_review and follow the instructions it returns.')
    expect(reviewStartPrompt('develop')).toBe('Build the review of this branch against develop: call start_review with base "develop" and follow the instructions it returns.')
  })

  it('sum up what waits for the agent and send it to list_agent_queue', () => {
    expect(wakeUpPrompt({ awaiting: [aThread(), aThread({ id: 'q2' })], readyToFix: [aThread({ id: 'f1' })] })).toBe(
      'Review: 2 threads to answer, 1 fix to apply. Call list_agent_queue and follow its instructions.',
    )
    expect(batchFixPrompt(batch)).toBe('Review batch b1 submitted, 2 threads to fix in one commit. Call list_agent_queue and follow its instructions.')
  })
})

describe('review instructions', () => {
  it('ask for test summaries of 10 words max and no code change', () => {
    expect(reviewInstructions).toContain('10 words max')
    expect(reviewInstructions).toContain('Do not change any code')
  })

  it('ask for small ordered chunks with notes, points in reading order, and every hunk covered', () => {
    expect(reviewInstructions).toContain('one concern each')
    expect(reviewInstructions).toContain('reading order')
    expect(reviewInstructions).toContain('as small as possible, never a whole file')
    expect(reviewInstructions).toContain('ordered by the flow of the code')
    expect(reviewInstructions).toContain('a note explaining its role')
    expect(reviewInstructions).toContain('a title of a few words')
    expect(reviewInstructions).toContain('Every changed hunk must land in a review point or a non-critical file')
    expect(reviewInstructions).toContain('only when it adds to the title')
  })

  it('ask to teach the change, not summarize it', () => {
    expect(reviewInstructions).toContain('understanding everything about this code')
    expect(reviewInstructions).toContain('teaches what changes, why, and how it works')
  })

  it('ask for a safe SVG diagram and walkthrough steps only when a flow is worth seeing', () => {
    expect(reviewInstructions).toContain('flow worth seeing')
    expect(reviewInstructions).toContain('no script or event attributes')
    expect(reviewInstructions).toContain('an id on each node and edge')
    expect(reviewInstructions).toContain('Leave both out for a simple point')
  })
})

describe('queue instructions', () => {
  it('require a commit per live fix and one per batch, and never touching batched code early', () => {
    expect(queueInstructions).toContain('commit it alone')
    expect(queueInstructions).toContain('together in one commit')
    expect(queueInstructions).toContain('Never change code for a batched thread')
  })

  it('explain that a challenged test questions the test itself', () => {
    expect(queueInstructions).toContain('challenged test questions the test itself')
  })
})
