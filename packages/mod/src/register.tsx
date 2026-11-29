import type { Register } from 'claude-code'
import { registerCommands, serveCommands } from './commands.ts'
import { registerAgentTools, serveAgentTools } from './tools.ts'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await registerAgentTools($)
    await registerCommands($)
    return next(e)
  })
  serveAgentTools(on)
  serveCommands(on)
}
