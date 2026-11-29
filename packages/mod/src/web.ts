import { read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'
import { refreshPane } from './pane.tsx'
import { webUrl } from './state.ts'

/**
 * Starts the bundled web server in the session's repo for the session's life, or reuses the running one.
 * Resolves its URL once printed. Rejects with the server's error output when it stops before.
 * The URL is cleared when the server stops, unless the mod unloaded first.
 */
export async function startWebServer($: EngineInterface) {
  const running = await read($, webUrl)
  if (running) return running
  return new Promise<string>((resolve, reject) => {
    void (async () => {
      let url: string | undefined
      let errors = ''
      try {
        for await (const chunk of $.process.spawn({ argv: ['node', `${$.plugin.root}/server/index.js`] })) {
          if (chunk.stream === 'stderr') errors += chunk.text
          const found = !url && chunk.stream === 'stdout' ? chunk.text.match(/https?:\/\/\S+/) : null
          if (found) {
            url = found[0]
            await update($, webUrl, () => url!)
            await refreshPane($)
            resolve(url)
          }
        }
      } catch (error) {
        errors ||= error instanceof Error ? error.message : String(error)
      }
      try {
        await update($, webUrl, () => null)
        await refreshPane($)
      } catch {}
      if (!url) reject(new Error(errors.trim() || 'the web server stopped before giving its URL'))
    })()
  })
}

/** Forgets a URL from before a reload: the reload ended that server. */
export async function forgetWebServer($: EngineInterface) {
  await update($, webUrl, () => null)
}

/** Registers `/code-review-web`. Command names stay literals: the engine reads them from the source. */
export async function registerWebCommand($: EngineInterface) {
  await $.command.register({ name: 'code-review-web', description: 'Open the review in a browser: starts the web UI server for this session' })
}

/** Runs `/code-review-web`: answers the web UI URL, starting its server when none runs. */
export function serveWebCommand(on: On) {
  on('command.run', { command: 'code-review-web' }, async $ => {
    try {
      return { text: `Review web UI: ${await startWebServer($)}` }
    } catch (error) {
      return { text: `The web UI failed to start: ${error instanceof Error ? error.message : String(error)}` }
    }
  })
}
