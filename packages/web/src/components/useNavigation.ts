import type { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useRef, useState } from 'react'
import { scrollIntoViewSteady } from '@/lib/scroll'
import type { Workspace } from '../api.ts'
import { connectLanguageServer, createNavigation, type Navigation } from './navigation.ts'

/**
 * Code navigation for the page through the server's language servers, `undefined` without any.
 * Each language server starts once a code view shows a file of its language.
 * `peeks` lists files opened in peek cards by a definition outside the shown code, newest first.
 */
export const useNavigation = (workspace: Workspace | undefined) => {
  const [navigation, setNavigation] = useState<Navigation>()
  const [peeks, setPeeks] = useState<string[]>([])
  const servers = workspace?.navigation ?? []
  const serversKey = servers.join(',')

  useEffect(() => {
    const root = workspace?.root
    if (!root || !servers.length) return
    const created = createNavigation({
      root,
      servers,
      connect: server => connectLanguageServer(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/lsp/${server}`),
      openPeek: file => setPeeks(open => [file, ...open.filter(other => other !== file)]),
    })
    setNavigation(created)
    return () => {
      created.close()
      setNavigation(undefined)
    }
  }, [workspace?.root, serversKey])

  const closePeek = useCallback((file: string) => setPeeks(open => open.filter(other => other !== file)), [])
  return { navigation, peeks, closePeek }
}

/**
 * Registers the code view of a card showing `file` with `navigation`, flashing the card when a definition lands in it.
 * Put `cardRef` on the card and pass `onView` to its code view.
 */
export const useNavigableCard = (navigation: Navigation | undefined, file: string) => {
  const cardRef = useRef<HTMLElement>(null)
  const [view, setView] = useState<EditorView>()
  useEffect(() => {
    if (!navigation || !view) return
    return navigation.register(view, file, () => {
      const card = cardRef.current
      if (!card) return
      card.classList.remove('animate-flash')
      void card.offsetWidth
      card.classList.add('animate-flash')
      scrollIntoViewSteady(card, 'nearest')
    })
  }, [navigation, view, file])
  return { cardRef, onView: setView }
}
