import i18n from '../i18n'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { CAPABILITIES } from 'shared-types'
import { useBaseCapability } from '../lib/useBaseCapability'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { CueGrid, type CueAction } from './CueGrid'
import { DEFAULT_SIZE_RATIO, type CueGridConfig } from './cueGridConfig'
import { stageFontSize } from '../lib/stageSize'

const ACTIONS: CueAction[] = [
  {
    get label() {
      return i18n.t('widgets:qa.strobe')
    },
    type: 'strobe',
  },
  {
    get label() {
      return i18n.t('widgets:qa.blackout')
    },
    type: 'blackout',
  },
  {
    get label() {
      return i18n.t('widgets:qa.sparks')
    },
    type: 'cold-spark',
  },
  {
    get label() {
      return i18n.t('widgets:qa.talkback')
    },
    type: 'talkback',
  },
]

/**
 * Ad-hoc show cues, bypassing any song timeline (docs/08 Use Case 4.5): strobe, blackout, sparks, talkback - sent as they are to the device that
 * provides `show-control` (the mock lighting today), wherever it runs (`useBaseCapability`). The widget only appears when one is installed
 * (registry.tsx's `requires`); "installed" and "reachable now" are different things, so an error still shows.
 */
export function QuickActionsWidget({ config }: { config: CueGridConfig }) {
  const { t } = useTranslation('widgets')
  const show = useBaseCapability(CAPABILITIES.showControl)
  const [error, setError] = useState<string | null>(null)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  async function fire(type: string) {
    const result = await show.send({ type })
    setError(result.status === 'error' ? (result.message ?? t('w.error')) : null)
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="min-h-0 flex-1">
        <CueGrid actions={ACTIONS} onFire={(type) => void fire(type)} fontSize={fontSize} />
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}
