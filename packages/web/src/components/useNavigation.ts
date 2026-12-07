import type { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useRef, useState } from 'react'
import { scrollIntoViewSteady } from '@/lib/scroll'
import type { Workspace } from '../api.ts'
import { connectLanguageServer, createNavigation, type Navigation } from './navigation.ts'

/**
 * Code navigation for the page once the server's language server answers, `undefined` without one.
 * `peeks` lists files opened in peek cards by a definition outside the shown code, newest first.
 */
export const useNavigation = (workspace: Workspace | undefined) => {
  const [navigation, setNavigation] = useState<Navigation>()
  const [peeks, setPeeks] = useState<string[]>([])

  useEffect(() => {
    const root = workspace?.root
    if (!root || !workspace.navigation) return
    let created: Navigation | undefined
    let isCurrent = true
    connectLanguageServer(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/lsp`)
      .then(transport => {
        if (!isCurrent) return
        created = createNavigation({ root, transport, openPeek: file => setPeeks(open => [file, ...open.filter(other => other !== file)]) })
        setNavigation(created)
      })
      .catch(() => undefined)
    return () => {
      isCurrent = false
      created?.close()
      setNavigation(undefined)
    }
  }, [workspace?.root, workspace?.navigation])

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
