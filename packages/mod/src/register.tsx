import type { Register } from 'claude-code'
import { startPolling, trackTurns } from './bridge.ts'
import { registerCommands, serveCommands } from './commands.ts'
import { renderPane } from './pane.tsx'
import { registerAgentTools, serveAgentTools } from './tools.ts'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await registerAgentTools($)
    await registerCommands($)
    startPolling($)
    return next(e)
  })
  serveAgentTools(on)
  serveCommands(on)
  trackTurns(on)
  on('ui.render', { component: 'Pane', requestId: 'review-assistant' }, ($, e) => renderPane($, e))
}
