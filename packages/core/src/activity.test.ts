import { describe, expect, it } from 'vitest'
import { activityLabel } from './activity.ts'

const root = '/repo'

describe('activity label', () => {
  it.each([
    [{ tool: 'Read', file_path: '/repo/src/a.ts' }, 'Reading src/a.ts'],
    [{ tool: 'Edit', file_path: '/repo/src/a.ts', old_string: 'a', new_string: 'b' }, 'Editing src/a.ts'],
    [{ tool: 'Write', file_path: '/elsewhere/b.ts', content: '' }, 'Editing /elsewhere/b.ts'],
    [{ tool: 'Bash', command: 'pnpm test', description: 'Run the tests' }, 'Run the tests'],
    [{ tool: 'Bash', command: 'git status\ngit log' }, 'Running git status'],
    [{ tool: 'Grep', pattern: 'useReview' }, 'Searching for useReview'],
    [{ tool: 'mcp__review-assistant__reply_thread', threadId: 't', text: 'x' }, 'Updating the review'],
    [{ tool: 'mcp__github__get_issue' }, 'Using get_issue'],
  ])('names %o as %s', (call, label) => {
    expect(activityLabel(call, root)).toBe(label)
  })

  it('cuts a long label', () => {
    expect(activityLabel({ tool: 'Bash', command: 'x'.repeat(100) }, root)).toHaveLength(60)
  })
})
