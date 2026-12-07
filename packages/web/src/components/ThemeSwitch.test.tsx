import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ThemeSwitch } from './ThemeSwitch.tsx'

const pageTheme = () => document.documentElement.dataset.theme

describe('ThemeSwitch', () => {
  afterEach(async () => {
    await userEvent.click(screen.getByRole('button', { name: 'System theme' }))
  })

  it('switches the page to dark, to light, and back to the system scheme', async () => {
    render(<ThemeSwitch />)
    await userEvent.click(screen.getByRole('button', { name: 'Dark theme' }))
    expect(pageTheme()).toBe('dark')
    expect(screen.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Light theme' }))
    expect(pageTheme()).toBe('light')
    expect(screen.getByRole('button', { name: 'Dark theme' })).toHaveAttribute('aria-pressed', 'false')

    await userEvent.click(screen.getByRole('button', { name: 'System theme' }))
    expect(pageTheme()).toBe('light')
    expect(screen.getByRole('button', { name: 'System theme' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the chosen theme after a reload', async () => {
    render(<ThemeSwitch />)
    await userEvent.click(screen.getByRole('button', { name: 'Dark theme' }))

    delete document.documentElement.dataset.theme
    vi.resetModules()
    await import('@/lib/theme')
    expect(pageTheme()).toBe('dark')
  })
})
