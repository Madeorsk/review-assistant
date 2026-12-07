import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CODE_THEMES, MAX_CODE_SIZE, MIN_CODE_SIZE, setCodeSettings, useCodeSettings, type CodeThemeName } from './code-settings.ts'

/** Theme picker and code size control shared by every code view. */
export const CodeSettings = () => {
  const { theme, size } = useCodeSettings()
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <label className="flex items-center gap-1.5">
        Code theme
        <select
          className="h-7 rounded-md border bg-background px-1.5 text-xs text-foreground"
          value={theme}
          onChange={event => setCodeSettings({ theme: event.target.value as CodeThemeName })}
        >
          {Object.keys(CODE_THEMES).map(name => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-1" role="group" aria-label="Code size">
        <Button type="button" variant="outline" size="icon-xs" aria-label="Smaller code" disabled={size <= MIN_CODE_SIZE} onClick={() => setCodeSettings({ size: size - 1 })}>
          <Minus />
        </Button>
        <span className="w-9 text-center tabular-nums">{`${size}px`}</span>
        <Button type="button" variant="outline" size="icon-xs" aria-label="Bigger code" disabled={size >= MAX_CODE_SIZE} onClick={() => setCodeSettings({ size: size + 1 })}>
          <Plus />
        </Button>
      </div>
    </div>
  )
}
