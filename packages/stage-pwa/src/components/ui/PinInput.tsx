import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from './IconButton'
import { INPUT_FREE } from './styles'

export interface PinInputProps {
  value: string
  /** Digits only, at most `length` of them. */
  onChange: (value: string) => void
  placeholder?: string
  /** For a field without a visible label (e.g. "PIN of Marco"). */
  ariaLabel?: string
  autoFocus?: boolean
  length?: number
  /** Classes for the row (the field and its eye button), e.g. `flex-1` beside a submit button. */
  className?: string
}

/**
 * A PIN field: masked by default - the screen on stage is visible to others, and screenshots or
 * screen sharing catch it - with the numeric keypad, and an eye button to show it while typing
 * (founding a band: a typo there locks the admin out). #898.
 *
 * Masked by drawing the dots ourselves over a text field whose glyphs are transparent - neither
 * `type="password"` nor `-webkit-text-security`: iOS Safari treats both as a password and lays its
 * "Save Password?" sheet over the app after founding a band or switching profile, ignoring
 * `autocomplete="off"` and `"one-time-code"` (seen on the iOS Simulator, tools/ios-sim; with the PIN
 * shown as plain text the sheet did not come). A PIN is not a password to keep in the keychain. The
 * caret stays visible (`-webkit-text-fill-color` hides the glyphs, not the caret); works in every browser.
 */
export function PinInput({ value, onChange, placeholder, ariaLabel, autoFocus, length = 4, className = '' }: PinInputProps) {
  const { t } = useTranslation('common')
  const [shown, setShown] = useState(false)
  const masked = !shown && value.length > 0
  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      <div className="relative min-w-0 flex-1">
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, length))}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoFocus={autoFocus}
          className={`h-form w-full min-w-0 px-3 text-center text-lg tracking-widest ${masked ? '[-webkit-text-fill-color:transparent]' : ''} ${INPUT_FREE}`}
        />
        {masked && (
          <span
            aria-hidden="true"
            data-testid="pin-mask"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-lg tracking-widest"
          >
            {'\u2022'.repeat(value.length)}
          </span>
        )}
      </div>
      <IconButton
        icon={shown ? 'eyeOff' : 'eye'}
        label={shown ? t('ui.hidePin') : t('ui.showPin')}
        variant="quiet"
        size="form"
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
      />
    </div>
  )
}
