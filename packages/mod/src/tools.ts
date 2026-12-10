import type { EngineInterface, On } from 'claude-code'
import { createAgentTools } from '@review-assistant/core'
import { noteActivity } from './bridge.ts'
import { refreshPane } from './pane.tsx'
import { reviewService } from './services.ts'

const PREFIX = 'mcp__review-assistant__'

function agentTools($: EngineInterface) {
  return createAgentTools(reviewService($))
}

/** Registers every core agent tool with its schema in the prompt from the start. */
export async function registerAgentTools($: EngineInterface) {
  for (const tool of agentTools($)) {
    await $.tool.register({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, isDeferred: false })
  }
}

/**
 * Answers calls to the registered agent tools; a tool error reaches the model as an error result.
 * Every tool call, of any tool, is also named as the agent's current activity; see `noteActivity`.
 */
export function serveAgentTools(on: On) {
  on('tool.call', async ($, e, next) => {
    noteActivity($, e)
    if (!e.tool.startsWith(PREFIX)) return next(e)
    const tool = agentTools($).find(candidate => PREFIX + candidate.name === e.tool)
    if (!tool) return next(e)
    const { tool: _, tool_use_id: __, ...input } = e
    const result = await tool.handler(input)
    if (!result.isError) await refreshPane($)
    return result.isError ? { deny: result.text } : { result: result.text }
  })
}
