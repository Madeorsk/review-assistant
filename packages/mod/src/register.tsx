import type { Register } from 'claude-code'
import { setActivity, startPolling, trackTurns } from './bridge.ts'
import { registerCommands, serveCommands } from './commands.ts'
import { renderPane, trackCursor } from './pane.tsx'
import { registerAgentTools, serveAgentTools } from './tools.ts'
import { forgetWebServer, registerWebCommand, serveWebCommand } from './web.ts'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await registerAgentTools($)
    await registerCommands($)
    await registerWebCommand($)
    await forgetWebServer($)
    await setActivity($)
    startPolling($)
    return next(e)
  })
  serveAgentTools(on)
  serveCommands(on)
  serveWebCommand(on)
  trackTurns(on)
  trackCursor(on)
  on('ui.render', { component: 'Pane', requestId: 'review-assistant' }, ($, e) => renderPane($, e))
}
