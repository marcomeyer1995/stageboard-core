import { useTranslation } from 'react-i18next'
import { FONTS, type Contrast, type Corners, type Font, type LookChoices, type Shadows } from '../lib/lookTokens'
import { BASE_LOOK, type ThemeId } from '../lib/ownDesigns'
import { Segmented } from './ui'

const NORMAL = 'normal'

/**
 * Corners, shadows, contrast and font of a design (#1077, docs/15 §8), in the design editor beside the accent colour. Each shows the
 * value drawn: the base design's own until one is changed (Marco, 2026-12-07: no "Design" option - the base is chosen above). Choosing
 * the base's own value again stores nothing, so the design keeps following its base there.
 */
export function LookSettings({ base, value: look, onChange: setLook }: { base: ThemeId; value: LookChoices; onChange: (change: Partial<LookChoices>) => void }) {
  const { t } = useTranslation('system')
  const own = BASE_LOOK[base]

  return (
    <div className="flex flex-col gap-4">
      <Segmented<Corners>
        label={t('look.corners')}
        showLabel
        value={look.corners ?? own.corners}
        onChange={(v) => setLook({ corners: v === own.corners ? null : v })}
        options={[{ value: 'square', label: t('look.square') }, { value: 'soft', label: t('look.soft') }, { value: 'round', label: t('look.round') }]}
      />
      <Segmented<Shadows>
        label={t('look.shadows')}
        showLabel
        value={look.shadows ?? own.shadows}
        onChange={(v) => setLook({ shadows: v === own.shadows ? null : v })}
        options={[{ value: 'off', label: t('look.off') }, { value: 'on', label: t('look.on') }]}
      />
      <Segmented<Contrast | typeof NORMAL>
        label={t('look.contrast')}
        showLabel
        value={look.contrast ?? NORMAL}
        onChange={(v) => setLook({ contrast: v === NORMAL ? null : v })}
        options={[{ value: NORMAL, label: t('look.normal') }, { value: 'high', label: t('look.high') }]}
      />
      <Segmented<Font>
        label={t('look.font')}
        showLabel
        columns={3}
        value={look.font ?? own.font}
        onChange={(v) => setLook({ font: v === own.font ? null : v })}
        options={(Object.keys(FONTS) as Font[]).map((font) => ({ value: font, label: t(`look.fonts.${font}`), fontFamily: FONTS[font].body }))}
      />
    </div>
  )
}
