import { MAX_TEXT_SCALE, MIN_TEXT_SCALE, TEXT_SCALE_STEP, useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { Stepper } from './ui'
import { useTranslation } from 'react-i18next'

/**
 * The device's text size in percent (Marco, 2026-12-08): the app's pages and the widgets' base size
 * together - a single widget still sets its own ratio in its "⋯" menu (ContentFontSizeConfigPanel.tsx).
 * The preview line is a widget line at the base size.
 *
 * − / + with the value between (Marco, 2026-10-16): the slider changed the size whenever a finger
 * scrolling the page brushed over it.
 */
export function TextSizeSettings() {
  const { t } = useTranslation('system')
  const textScale = useContentFontSizeStore((state) => state.textScale)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const setTextScale = useContentFontSizeStore((state) => state.setTextScale)

  return (
    <div className="flex flex-col gap-2 text-ink-soft">
      <Stepper label={t('textSize.scale')} value={textScale} unit="%" min={MIN_TEXT_SCALE} max={MAX_TEXT_SCALE} step={TEXT_SCALE_STEP} onChange={setTextScale} />
      <p style={{ fontSize: baseFontSize, lineHeight: 1.3 }} className="overflow-x-auto whitespace-nowrap rounded-control bg-control px-2 py-1 font-sb-mono text-ink">
        1. Highway to Hell
      </p>
    </div>
  )
}
