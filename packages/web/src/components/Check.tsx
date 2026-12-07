import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

/** A labelled checkbox. `name` replaces the label as its accessible name, which should contain the label. */
export const Check = ({ label, name, checked, onChange }: { label: string; name?: string; checked: boolean; onChange: (checked: boolean) => void }) => {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} aria-label={name} checked={checked} onCheckedChange={value => onChange(value === true)} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  )
}
