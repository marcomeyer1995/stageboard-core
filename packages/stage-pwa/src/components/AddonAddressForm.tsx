import { useId } from 'react'
import { Button, Field } from './ui'

/**
 * One GitHub address row of the add-on page (#1041) - the list address and the add-on address look the same: the label on its own
 * line above the whole row, then field and action on one level. The action has one width in both rows, so the two buttons stand exactly above each other; an error sits under the field and moves nothing beside it.
 */
export function AddonAddressForm({
  label,
  placeholder,
  value,
  onChange,
  action,
  actionDisabled,
  onSubmit,
  error,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  action: string
  actionDisabled: boolean
  onSubmit: () => void
  error?: string
}) {
  const id = useId()
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) onSubmit()
      }}
    >
      <label htmlFor={id} className="min-w-0 text-sm font-semibold text-ink-soft">
        {label}
      </label>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Field id={id} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} error={error} />
        </div>
        <Button type="submit" disabled={actionDisabled} className="w-32 flex-shrink-0">
          {action}
        </Button>
      </div>
    </form>
  )
}
