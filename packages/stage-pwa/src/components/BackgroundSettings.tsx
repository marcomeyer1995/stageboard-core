import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromHex, parseRgb, toHex, type Rgb } from '../lib/accentColour'
import { backgroundTokens, TINTS, type Background, type Tint } from '../lib/backgroundTokens'
import { BASE_LOOK, type ThemeId } from '../lib/ownDesigns'
import { ColourWheelDialog } from './ColourWheelDialog'
import { Segmented } from './ui'

const OWN = 'own'
/** Where the wheel opens for a named tint: white (none), orange, blue. */
const WHEEL_START: Record<Exclude<Tint, `#${string}`>, Rgb> = { neutral: [255, 255, 255], warm: [255, 170, 90], cool: [90, 150, 255] }

/**
 * Backgrounds of a design (#1077, Marco 2026-12-07: "a few controls"): how bright (black, dark, light) and a tint (neutral, warm, cool
 * or one's own colour). Cards, controls and every text colour follow from these, always readable (backgroundTokens.ts). Like the other
 * choices, each shows the value drawn - the base's own until changed - and choosing the base's own again stores nothing.
 */
export function BackgroundSettings({
  base,
  background,
  tint,
  onChange,
}: {
  base: ThemeId
  background: Background | null
  tint: Tint | null
  onChange: (change: { background?: Background | null; tint?: Tint | null }) => void
}) {
  const { t } = useTranslation('system')
  const own = BASE_LOOK[base]
  const shownBackground = background ?? own.background
  const shownTint = tint ?? own.tint
  const [wheelOpen, setWheelOpen] = useState(false)
  const setTint = (next: Tint) => onChange({ tint: next === own.tint ? null : next })
  // A tint shows in the cards it colours, at the brightness chosen.
  const cardsIn = (colour: Rgb): Rgb => parseRgb(backgroundTokens(shownBackground, toHex(colour))['--sb-surface']!)!
  const wheelStart = (): Rgb => (shownTint.startsWith('#') ? fromHex(shownTint)! : WHEEL_START[shownTint as Exclude<Tint, `#${string}`>])

  return (
    <div className="flex flex-col gap-4">
      <Segmented<Background>
        label={t('look.background')}
        showLabel
        value={shownBackground}
        onChange={(v) => onChange({ background: v === own.background ? null : v })}
        options={[{ value: 'black', label: t('look.black') }, { value: 'dark', label: t('look.dark') }, { value: 'light', label: t('look.light') }]}
      />
      <Segmented<Exclude<Tint, `#${string}`> | typeof OWN>
        label={t('look.tint')}
        showLabel
        value={shownTint.startsWith('#') ? OWN : (shownTint as Exclude<Tint, `#${string}`>)}
        onChange={(v) => (v === OWN ? setWheelOpen(true) : setTint(v))}
        onSelectedTap={() => shownTint.startsWith('#') && setWheelOpen(true)}
        options={[...TINTS.map((v) => ({ value: v, label: t(`look.tints.${v}`) })), { value: OWN, label: t('look.tints.own') }]}
      />
      {wheelOpen && (
        <ColourWheelDialog
          title={t('look.tintTitle')}
          initial={wheelStart()}
          preview={cardsIn}
          onClose={() => setWheelOpen(false)}
          onApply={(colour) => {
            setTint(toHex(colour))
            setWheelOpen(false)
          }}
        />
      )}
    </div>
  )
}
