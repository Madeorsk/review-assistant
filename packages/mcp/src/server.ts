import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { AgentTool } from '@review-assistant/core'

/** An MCP server exposing `tools` with their JSON Schemas as-is. Connect it to a transport to serve. */
export const createMcpServer = (tools: AgentTool[]) => {
  const server = new Server({ name: 'review-assistant', version: '0.1.0' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: { type: 'object' as const, ...tool.inputSchema } })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async request => {
    const tool = tools.find(candidate => candidate.name === request.params.name)
    if (!tool) return { content: [{ type: 'text' as const, text: `Unknown tool ${request.params.name}` }], isError: true }
    const result = await tool.handler(request.params.arguments ?? {})
    return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError ?? false }
  })
  return server
}
