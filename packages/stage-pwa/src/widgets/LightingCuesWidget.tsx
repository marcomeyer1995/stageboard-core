import i18n from '../i18n'
import { useTranslation } from 'react-i18next'
import { useShowPart } from '../lib/widgetParts'
import { useState } from 'react'
import { CAPABILITIES, LIGHTING_EVENTS } from 'shared-types'
import { useBaseCapability } from '../lib/useBaseCapability'
import { useDeviceStateStore } from '../store/useDeviceStateStore'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { CueGrid, type CueAction } from './CueGrid'
import { DEFAULT_SIZE_RATIO, type CueGridConfig } from './cueGridConfig'
import { stageFontSize } from '../lib/stageSize'

const ACTIONS: CueAction[] = [
  {
    get label() {
      return i18n.t('widgets:light.full')
    },
    type: 'full',
  },
  {
    get label() {
      return i18n.t('widgets:light.dim')
    },
    type: 'dim',
  },
  {
    get label() {
      return i18n.t('widgets:light.chase')
    },
    type: 'chase',
  },
  {
    get label() {
      return i18n.t('widgets:light.color')
    },
    type: 'color-change',
  },
]

/**
 * Light cues (docs/07): a scene of the base capability `lighting` (`lighting.scene { scene }`, shared-types `baseCapabilities.ts`) - to any light whose
 * add-on implements `lighting`, wherever it runs (`useBaseCapability`). "Zuletzt" is the light's own state (`scene`, docs/36 §5a), the same on every
 * device of the band.
 */
export function LightingCuesWidget({ config }: { config: CueGridConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showLast = useShowPart('last')
  const light = useBaseCapability(CAPABILITIES.lighting)
  const lastScene = useDeviceStateStore((state) => (light.device ? state.values[light.device.id]?.scene : undefined))
  const [error, setError] = useState<string | null>(null)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  async function fire(scene: string) {
    const result = await light.send({ type: LIGHTING_EVENTS.scene, payload: { scene } })
    setError(result.status === 'error' ? (result.message ?? t('w.error')) : null)
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="min-h-0 flex-1">
        <CueGrid actions={ACTIONS} onFire={(type) => void fire(type)} fontSize={fontSize} />
      </div>
      {showLast && typeof lastScene === 'string' && (
        <p className="text-xs text-ink-faint">
          {t('light.last')}: {ACTIONS.find((action) => action.type === lastScene)?.label ?? lastScene}
        </p>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}
