import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ACCENTS, choiceColour, fromHex, toHex, type Rgb } from '../lib/accentColour'
import { accentInDesign, useThemeStore } from '../store/useThemeStore'
import { ColourWheelDialog } from './ColourWheelDialog'
import { Icon } from './Icon'
import { CONTROL, FOCUS } from './ui/styles'

const css = (c: Rgb) => `rgb(${c.join(' ')})`

/** The mark on the chosen colour: centred, on its own small plate so it reads on any colour. */
function ChosenMark() {
  return (
    <span className="flex size-8 items-center justify-center rounded-control bg-surface text-ink">
      <Icon name="check" className="block" />
    </span>
  )
}

/**
 * The accent colour of one's own (#1077 step 1): the design's own, one of the palette, or one's own from the colour wheel - on this
 * device, over the chosen design. Every colour shows as it will look in the design drawn now: one that would not stand out from its
 * background is made darker or lighter there (Marco, 2026-12-07: nothing greyed out).
 */
export function AccentPicker() {
  const { t } = useTranslation('system')
  const accent = useThemeStore((state) => state.accent)
  const setAccent = useThemeStore((state) => state.setAccent)
  // Drawn again whenever the design changes: how a colour shows depends on its background.
  useThemeStore((state) => `${state.themeId}/${state.lightDark}`)
  const [wheelOpen, setWheelOpen] = useState(false)
  const own = accent?.startsWith('#') ? fromHex(accent) : null

  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('theme.accent')}>
      <button
        type="button"
        role="radio"
        aria-checked={accent === null}
        onClick={() => setAccent(null)}
        className={`flex min-h-form items-center justify-between gap-2 border-2 bg-control px-4 text-left text-base text-ink [@media(hover:hover)]:hover:bg-control-hover ${CONTROL} ${FOCUS} ${
          accent === null ? 'border-ink' : 'border-transparent'
        }`}
      >
        <span>{t('theme.accentFromDesign')}</span>
        {accent === null && <Icon name="check" className="block" />}
      </button>
      <div className="grid grid-cols-6 gap-2">
        {ACCENTS.map((option) => {
          const chosen = option.id === accent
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
          initial={own ?? choiceColour(accent) ?? ACCENTS[0]!.rgb}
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
