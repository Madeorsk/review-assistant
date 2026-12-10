import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown.tsx'

const source = ['Change `b`:', '', '```js', 'const b = 2', 'if (b) {', '  return b', '}', '```'].join('\n')

describe('Markdown', () => {
  it('shows fenced code as a code block, line by line, keeping inline code inline', () => {
    render(<Markdown source={source} />)
    const block = screen.getByRole('region', { name: 'Code block' })
    expect([...block.querySelectorAll('.cm-line')].map(line => line.textContent)).toEqual(['const b = 2', 'if (b) {', '  return b', '}'])
    expect(screen.getByText('b', { selector: 'p > code' })).toBeInTheDocument()
  })

  it('highlights the code in its language', async () => {
    render(<Markdown source={source} />)
    const block = screen.getByRole('region', { name: 'Code block' })
    await waitFor(() => expect(block.querySelector('.cm-line span')).toHaveTextContent('const'))
  })

  it('colors the added and removed lines of a diff', async () => {
    render(<Markdown source={['```diff', '@@ -1 +1 @@', '-old()', '+next()', '```'].join('\n')} />)
    const block = screen.getByRole('region', { name: 'Code block' })
    await waitFor(() => expect([...block.querySelectorAll('.cm-line > span')].map(span => span.textContent)).toEqual(['@@ -1 +1 @@', '-old()', '+next()']))
  })

  it('highlights code naming no language in the language of the given file', async () => {
    render(<Markdown source={'```\nconst b = 2\n```'} codeFile="src/a.ts" />)
    const block = screen.getByRole('region', { name: 'Code block' })
    await waitFor(() => expect(block.querySelector('.cm-line span')).toHaveTextContent('const'))
  })

  it.each([
    ['named php', '```php\nreturn $b;\n```', undefined],
    ['of a PHP file', '```\nreturn $b;\n```', 'src/A.php'],
  ])('highlights PHP code %s that has no opening tag', async (_, markdown, codeFile) => {
    render(<Markdown source={markdown} codeFile={codeFile} />)
    const block = screen.getByRole('region', { name: 'Code block' })
    await waitFor(() => expect(block.querySelector('.cm-line span')).toHaveTextContent('return'))
  })

  it('shows the new code when the message changes', () => {
    const { rerender } = render(<Markdown source={source} />)
    rerender(<Markdown source={'```\nnext()\n```'} />)
    expect(screen.getAllByRole('region', { name: 'Code block' })).toHaveLength(1)
    expect(screen.getByRole('region', { name: 'Code block' })).toHaveTextContent('next()')
  })
})
