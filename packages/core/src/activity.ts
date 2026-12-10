/** What the agent is doing right now, in a few words, e.g. `Reading src/a.ts`, and since when, as an ISO 8601 string. */
export type Activity = { text: string; at: string }

/** Repo-relative path of the branch's activity file, beside its review file. */
export const activityPath = (branch: string) => `.claude/code-review/${branch}.activity`

const MAX_LABEL_LENGTH = 60

const short = (text: string) => {
  const line = text.trim().split('\n')[0]
  return line.length > MAX_LABEL_LENGTH ? `${line.slice(0, MAX_LABEL_LENGTH - 1)}…` : line
}

const field = (call: Record<string, unknown>, key: string) => (typeof call[key] === 'string' ? (call[key] as string) : '')

/**
 * A few words on a tool call, its paths relative to `root`: `Reading src/a.ts`, `Editing src/a.ts`, the description of a Bash command,
 * `Updating the review` for the review-assistant tools, else `Using <tool>`.
 */
export const activityLabel = (call: { tool: string } & Record<string, unknown>, root: string) => {
  const path = (key: string) => {
    const value = field(call, key)
    return value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value
  }
  switch (call.tool) {
    case 'Read':
      return `Reading ${path('file_path')}`
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      return `Editing ${path('file_path')}`
    case 'NotebookEdit':
      return `Editing ${path('notebook_path')}`
    case 'Bash':
      return short(field(call, 'description') || `Running ${field(call, 'command')}`)
    case 'Grep':
      return `Searching for ${short(field(call, 'pattern'))}`
    case 'Glob':
      return `Looking for ${short(field(call, 'pattern'))}`
    case 'WebSearch':
      return `Searching the web for ${short(field(call, 'query'))}`
    case 'WebFetch':
      return `Reading ${short(field(call, 'url'))}`
    case 'Agent':
    case 'Task':
      return short(field(call, 'description') || 'Running a subagent')
  }
  const name = call.tool.split('__').at(-1) ?? call.tool
  return call.tool.includes('review-assistant') ? 'Updating the review' : `Using ${name}`
}
