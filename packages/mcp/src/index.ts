import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createAgentTools } from '@review-assistant/core'
import { createMcpServer } from './server.ts'
import { createNodeService } from './services.ts'

const service = createNodeService(process.cwd())
await createMcpServer(createAgentTools(service)).connect(new StdioServerTransport())
