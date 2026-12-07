import { useTranslation } from 'react-i18next'
import { FONTS, type Contrast, type Corners, type Font, type Shadows } from '../lib/lookTokens'
import { useThemeStore } from '../store/useThemeStore'
import { Segmented } from './ui'

/** "Design" stands for the design's own value (null in the store). */
const DESIGN = 'design'

/**
 * Corners, shadows, contrast and font of one's own (#1077 step 2, docs/15 §8) - each the design's own or a choice over it, on this device.
 * Beside the accent colour (AccentPicker.tsx) in System → Dieses Gerät → Aussehen.
 */
export function LookSettings() {
  const { t } = useTranslation('system')
  const look = useThemeStore((state) => state.look)
  const setLook = useThemeStore((state) => state.setLook)
  const design = { value: DESIGN, label: t('look.design') } as const

  return (
    <div className="flex flex-col gap-4">
      <Segmented<Corners | typeof DESIGN>
        label={t('look.corners')}
        showLabel
        value={look.corners ?? DESIGN}
        onChange={(v) => setLook({ corners: v === DESIGN ? null : v })}
        options={[design, { value: 'square', label: t('look.square') }, { value: 'soft', label: t('look.soft') }, { value: 'round', label: t('look.round') }]}
      />
      <Segmented<Shadows | typeof DESIGN>
        label={t('look.shadows')}
        showLabel
        value={look.shadows ?? DESIGN}
        onChange={(v) => setLook({ shadows: v === DESIGN ? null : v })}
        options={[design, { value: 'off', label: t('look.off') }, { value: 'on', label: t('look.on') }]}
      />
      <Segmented<Contrast | typeof DESIGN>
        label={t('look.contrast')}
        showLabel
        value={look.contrast ?? DESIGN}
        onChange={(v) => setLook({ contrast: v === DESIGN ? null : v })}
        options={[design, { value: 'high', label: t('look.high') }]}
      />
      <Segmented<Font | typeof DESIGN>
        label={t('look.font')}
        showLabel
        columns={3}
        value={look.font ?? DESIGN}
        onChange={(v) => setLook({ font: v === DESIGN ? null : v })}
        options={[
          design,
          ...(Object.keys(FONTS) as Font[]).map((font) => ({ value: font, label: t(`look.fonts.${font}`), fontFamily: FONTS[font].body })),
        ]}
      />
    </div>
  )
}
