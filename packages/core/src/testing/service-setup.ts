import { createGitReader } from '../git.ts'
import { createReviewService } from '../service.ts'
import { createSettingsStore } from '../settings.ts'
import { createReviewStore } from '../store.ts'
import { createAgentTools } from '../tools.ts'
import { createGitRepo } from './git-repo.ts'
import { createMemoryStorage } from './memory-storage.ts'

/** A review service and its agent tools over a temp git repo on branch `feat/x`, with deterministic ids and clock. `files` holds what it stores, the user's home being `/home/me`. */
export const setupService = () => {
  const repo = createGitRepo()
  repo.commit({ 'a.ts': 'one\ntwo\nthree\n' })
  repo.git('switch', '-q', '-c', 'feat/x')
  repo.commit({ 'a.ts': 'one\nTWO\nthree\n', 'b.test.ts': 'it("works")\n' })
  const { storage, files } = createMemoryStorage()
  const settings = createSettingsStore(storage, async () => '/home/me')
  const store = createReviewStore(storage, { historySize: settings.historySize })
  let ids = 0
  const service = createReviewService({
    store,
    settings,
    git: createGitReader(repo.process),
    now: () => '2026-11-28T10:00:00.000Z',
    newId: () => `id-${++ids}`,
  })
  const tools = createAgentTools(service)
  const call = async (name: string, input: unknown = {}) => {
    const tool = tools.find(t => t.name === name)
    if (!tool) throw new Error(`no tool ${name}`)
    return tool.handler(input)
  }
  return { repo, store, files, service, tools, call }
}
