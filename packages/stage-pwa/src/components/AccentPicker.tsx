import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ACCENTS, choiceColour, toHex, type AccentChoice, type Rgb } from '../lib/accentColour'
import { BASE_LOOK, type ThemeId } from '../lib/ownDesigns'
import { accentInDesign, currentBase, useThemeStore } from '../store/useThemeStore'
import { ColourWheelDialog } from './ColourWheelDialog'
import { Icon } from './Icon'
import { CONTROL, FOCUS } from './ui/styles'

const css = (c: Rgb) => `rgb(${c.join(' ')})`
const same = (a: Rgb, b: Rgb) => a.every((v, i) => v === b[i])

/** The mark on the chosen colour: centred, on its own small plate so it reads on any colour. */
function ChosenMark() {
  return (
    <span className="flex size-8 items-center justify-center rounded-control bg-surface text-ink">
      <Icon name="check" className="block" />
    </span>
  )
}

/**
 * The accent colour of a design (#1077): one of the palette or one's own from the colour wheel - in the design editor. The base
 * design's colour shows as chosen until another is picked (no "colour of the design" row, Marco 2026-12-07); picking it again stores
 * nothing, so the design keeps following its base. Every colour shows as it will look in the design drawn now: one that would not
 * stand out from its background is made darker or lighter there (Marco, 2026-12-07: nothing greyed out).
 */
export function AccentPicker({ base, value: accent, onChange }: { base: ThemeId; value: AccentChoice | null; onChange: (accent: AccentChoice | null) => void }) {
  const { t } = useTranslation('system')
  // Drawn again whenever the base design changes: how a colour shows depends on its background.
  useThemeStore((state) => `${currentBase(state)}/${state.lightDark}/${JSON.stringify(state.previewing)}`)
  const [wheelOpen, setWheelOpen] = useState(false)
  const baseColour = BASE_LOOK[base].accent
  const shown = choiceColour(accent) ?? baseColour
  const inPalette = ACCENTS.find((option) => same(option.rgb, shown))
  const own = inPalette ? null : shown
  const setAccent = (choice: AccentChoice) => onChange(same(choiceColour(choice)!, baseColour) ? null : choice)

  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('theme.accent')}>
      <div className="grid grid-cols-6 gap-2">
        {ACCENTS.map((option) => {
          const chosen = option === inPalette
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={t(`theme.colours.${option.id}`)}
              title={t(`theme.colours.${option.id}`)}
              onClick={() => setAccent(option.id)}
              style={{ backgroundColor: css(accentInDesign(option.rgb)) }}
              className={`flex h-form w-full min-w-0 items-center justify-center border-2 ${CONTROL} ${FOCUS} ${chosen ? 'border-ink' : 'border-transparent'}`}
            >
              {chosen && <ChosenMark />}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        role="radio"
        aria-checked={own !== null}
        onClick={() => setWheelOpen(true)}
        className={`flex min-h-form items-center justify-between gap-2 border-2 bg-control px-4 text-left text-base text-ink [@media(hover:hover)]:hover:bg-control-hover ${CONTROL} ${FOCUS} ${
          own ? 'border-ink' : 'border-transparent'
        }`}
      >
        <span>{t('theme.accentOwn')}</span>
        {own && (
          <span className="flex items-center gap-2">
            <span aria-hidden className="block aspect-[12/7] w-12 rounded-control" style={{ backgroundColor: css(accentInDesign(own)) }} />
            <Icon name="check" className="block" />
          </span>
        )}
      </button>
      {wheelOpen && (
        <ColourWheelDialog
          initial={shown}
          onClose={() => setWheelOpen(false)}
          onApply={(colour) => {
            setAccent(toHex(colour))
            setWheelOpen(false)
          }}
        />
      )}
    </div>
  )
}
