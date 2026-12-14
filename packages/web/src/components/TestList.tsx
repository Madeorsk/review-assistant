import { anchorLabel, type DiffFile, type Review, type TestEntry } from '@review-assistant/core'
import { Check as CheckIcon, Code, Flag } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { scrollIntoViewSteady } from '@/lib/scroll'
import { cn } from '@/lib/utils'
import { api, useFileText } from '../api.ts'
import { CommentableCode } from './CommentableCode.tsx'
import type { Navigation } from './navigation.ts'
import { useNavigableCard } from './useNavigation.ts'
import { Composer, ThreadView } from './ThreadView.tsx'

type Shared = {
  review: Review
  /** Called by a test's OK button in place of saving its verdict. */
  onJudge?: (test: TestEntry) => void
  /** Called with the id of a test pressed while not focused. */
  onFocus?: (testId: string) => void
  files: readonly DiffFile[]
  navigation: Navigation | undefined
  act: (action: () => Promise<unknown>) => void
}

const TestCode = ({ test, review, files, navigation, act }: Shared & { test: TestEntry }) => {
  const text = useFileText(test.file, review.head)
  const { cardRef, onView } = useNavigableCard(navigation, test.file)
  if (text === undefined) return null
  return (
    <section ref={cardRef}>
      <CommentableCode
        review={review}
        file={test.file}
        text={text}
        hunks={files.find(file => file.path === test.file)?.hunks ?? []}
        range={test.range}
        extensions={navigation?.extensionsFor(test.file)}
        onView={onView}
        act={act}
      />
    </section>
  )
}

const TestRow = ({
  test,
  focused,
  challengeSignal,
  revealSignal,
  ...shared
}: Shared & { test: TestEntry; focused: boolean; challengeSignal?: number; revealSignal?: number }) => {
  const { review, act } = shared
  const [isChallenging, setIsChallenging] = useState(false)
  const [showCode, setShowCode] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  const pressed = useRef(false)
  const lastReveal = useRef(revealSignal)
  const threads = review.threads.filter(thread => 'testId' in thread.anchor && thread.anchor.testId === test.id)
  const label = `${test.file}:${test.range.start}-${test.range.end}`

  /** A focus made by a press leaves the scroll where it is; a new `revealSignal` scrolls anyway. */
  useEffect(() => {
    const revealed = revealSignal !== lastReveal.current
    lastReveal.current = revealSignal
    const byPress = pressed.current
    pressed.current = false
    if (focused && row.current && (revealed || !byPress)) return scrollIntoViewSteady(row.current, 'center')
  }, [focused, revealSignal])

  useEffect(() => {
    if (challengeSignal) setIsChallenging(true)
  }, [challengeSignal])

  return (
    <li
      ref={row}
      aria-label={test.title}
      aria-current={focused || undefined}
      onMouseDown={() => {
        if (focused || !shared.onFocus) return
        pressed.current = true
        shared.onFocus(test.id)
      }}
      className={cn(
        'grid scroll-mt-6 gap-2 rounded-xl border bg-card p-3 transition-opacity duration-200',
        focused ? 'border-primary ring-2 ring-primary/40' : 'cursor-pointer opacity-50 hover:opacity-90',
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-medium">{test.title}</span>
          {test.summary ? <span className="text-sm text-muted-foreground">{test.summary}</span> : null}
          <span className="font-mono text-xs text-muted-foreground">{label}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="sm" aria-pressed={showCode} onClick={() => setShowCode(shown => !shown)}>
            <Code data-icon="inline-start" />
            Code
          </Button>
          <Button
            type="button"
            size="sm"
            variant={test.verdict === 'ok' ? 'default' : 'outline'}
            aria-pressed={test.verdict === 'ok'}
            onClick={() => (shared.onJudge ? shared.onJudge(test) : act(() => api.setVerdict(test.id, test.verdict === 'ok' ? 'none' : 'ok')))}
          >
            <CheckIcon data-icon="inline-start" />
            OK
          </Button>
          <Button
            type="button"
            size="sm"
            variant={test.verdict === 'challenged' ? 'destructive' : 'outline'}
            aria-expanded={isChallenging}
            onClick={() => setIsChallenging(open => !open)}
          >
            <Flag data-icon="inline-start" />
            Challenge
          </Button>
        </div>
      </div>
      {isChallenging ? (
        <Composer
          rangeLabel={`test: ${test.title}`}
          autoFocus
          onSubmit={comment =>
            act(async () => {
              await api.challenge(test.id, comment)
              setIsChallenging(false)
            })
          }
        />
      ) : null}
      {showCode ? <TestCode test={test} {...shared} /> : null}
      {threads.map(thread => (
        <ThreadView
          key={thread.id}
          thread={thread}
          anchor={anchorLabel(review, thread.anchor)}
          onReply={text => act(() => api.reply(thread.id, text))}
          onValidate={() => act(() => api.validate(thread.id))}
          onApplyNow={applyNow => act(() => api.setApplyNow(thread.id, applyNow))}
          onSolve={() => act(() => api.solve(thread.id))}
        />
      ))}
    </li>
  )
}

/**
 * The tests of the review: title, detail when present and file, an OK toggle and a Challenge opening a composer
 * whose thread then shows under the test. `focusedTest` scrolls to that test, again on each new `revealSignal`, and each new `challengeSignal` opens its challenge.
 * Each test's code shows on demand.
 */
export const TestList = ({
  focusedTest,
  challengeSignal,
  revealSignal,
  ...shared
}: Shared & { focusedTest?: string; challengeSignal?: number; revealSignal?: number }) => (
  <section aria-label="Tests" className="grid gap-3">
    <h2 className="text-lg font-semibold tracking-tight">Tests</h2>
    <ul className="grid gap-2">
      {shared.review.tests.map(test => (
        <TestRow
          key={test.id}
          test={test}
          focused={focusedTest === test.id}
          challengeSignal={focusedTest === test.id ? challengeSignal : undefined}
          revealSignal={revealSignal}
          {...shared}
        />
      ))}
    </ul>
  </section>
)
