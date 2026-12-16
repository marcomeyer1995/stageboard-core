import { useTranslation } from 'react-i18next'
import type { PluginInstallation } from 'shared-types'
import { addonHelpers } from '../lib/addonRepository'
import { InfoHint } from './ui'

/**
 * "Braucht Hilfsprogramm: yt-dlp (Desktop)" on the card of an add-on that needs a native helper (docs/32 §10), with what a helper app is
 * behind ⓘ - the same line on every add-on card: installed, built in and available, and in the catalogue. Nothing for an add-on without one.
 */
export function AddonHelperHint({ helpers }: { helpers: PluginInstallation['helpers'] }) {
  const { t } = useTranslation('addons')
  const needed = addonHelpers({ helpers })
  if (needed.length === 0) return null
  return (
    <p className="mt-1 break-words text-base text-ink-soft">
      {t('catalog.helperHint', { list: needed.map((helper) => t(`catalog.helperOn.${helper.platform}`, { name: helper.name })).join(', ') })}{' '}
      <InfoHint text={t('catalog.helperInfo')} label={t('catalog.helperInfoLabel')} />
    </p>
  )
}
