import { Monitor, Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { setTheme, useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const CHOICES = [
  { choice: 'system', Icon: Monitor, label: 'System theme' },
  { choice: 'light', Icon: Sun, label: 'Light theme' },
  { choice: 'dark', Icon: Moon, label: 'Dark theme' },
] as const

/** Three toggle buttons switching the page between the system's scheme, light and dark. */
export const ThemeSwitch = () => {
  const theme = useTheme()
  return (
    <div role="group" aria-label="Theme" className="flex items-center gap-0.5 rounded-md border p-0.5">
      {CHOICES.map(({ choice, Icon, label }) => (
        <Button
          key={choice}
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          aria-pressed={theme === choice}
          className={cn('text-muted-foreground', theme === choice && 'bg-muted text-foreground')}
          onClick={() => setTheme(choice)}
        >
          <Icon />
        </Button>
      ))}
    </div>
  )
}
