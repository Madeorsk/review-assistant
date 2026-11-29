import type { Register } from 'claude-code'
import { registerAgentTools, serveAgentTools } from './tools.ts'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await registerAgentTools($)
    return next(e)
  })
  serveAgentTools(on)
}
