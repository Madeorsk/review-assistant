import { describe, expect, it } from 'vitest'
import { queueInstructions, reviewInstructions, reviewStartPrompt, wakeUpPrompt } from './prompts.ts'
import { aThread } from './testing/fixtures.ts'
import { setupService } from './testing/service-setup.ts'

const toolNames = new Set(setupService().tools.map(tool => tool.name))
const mentionedTools = (prompt: string) => prompt.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []

describe('agent prompts', () => {
  it('only mention tools that exist', () => {
    const thread = aThread()
    for (const prompt of [reviewStartPrompt(), reviewInstructions, queueInstructions, wakeUpPrompt({ awaiting: [thread], readyToFix: [thread] })]) {
      for (const name of mentionedTools(prompt)) expect(toolNames).toContain(name)
    }
  })

  it('show one readable line, leaving the instructions to the tools', () => {
    for (const prompt of [reviewStartPrompt('develop'), wakeUpPrompt({ awaiting: [aThread()], readyToFix: [] })]) {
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
  })
})

describe('review instructions', () => {
  it('ask for test summaries of 10 words max and no code change', () => {
    expect(reviewInstructions).toContain('10 words max')
    expect(reviewInstructions).toContain('Do not change any code')
  })

  it('ask for points in reading order, titled items in flow order, small code items, and every hunk covered', () => {
    expect(reviewInstructions).toContain('one concern each')
    expect(reviewInstructions).toContain('reading order')
    expect(reviewInstructions).toContain('As small as possible, never a whole file')
    expect(reviewInstructions).toContain('Order items by the flow')
    expect(reviewInstructions).toContain('Never last, as a recap')
    expect(reviewInstructions).toContain('a title of a few words')
    expect(reviewInstructions).toContain('Every changed hunk must land in a code item or a non-critical file')
    expect(reviewInstructions).toContain('only when it adds to the title')
  })

  it('ask to teach the change in plain, short words', () => {
    expect(reviewInstructions).toContain('understanding everything about this code')
    expect(reviewInstructions).toContain('plain, simple words and short sentences')
    expect(reviewInstructions).toContain('40 words max')
    expect(reviewInstructions).toContain('25 words max')
  })

  it('offer every item kind: code, safe SVG diagram, image, text, walkthrough', () => {
    expect(reviewInstructions).toContain('Pick the kinds that make the point understood')
    for (const kind of ['- code:', '- diagram:', '- image:', '- text:', '- walkthrough:']) expect(reviewInstructions).toContain(kind)
    expect(reviewInstructions).toContain('no script or event attributes')
    expect(reviewInstructions).toContain('an id on each node and edge')
  })
})

describe('queue instructions', () => {
  it('require a commit per fix, and say batched comments arrive together', () => {
    expect(queueInstructions).toContain('commit it alone')
    expect(queueInstructions).toContain('Batched comments reach you all at once')
  })

  it('explain that a challenged test questions the test itself', () => {
    expect(queueInstructions).toContain('challenged test questions the test itself')
  })
})
