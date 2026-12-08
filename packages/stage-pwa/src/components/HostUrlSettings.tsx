import { useState } from 'react'
import { getAutomaticHostUrl, overrideForTypedUrl } from '../lib/hostUrl'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { pairsWithHost } from '../lib/native'
import { useCurrentHost, type CurrentHost } from '../lib/useCurrentHost'
import { NetworkHostList } from './NetworkHostList'
import { INPUT_FREE } from './ui/styles'
import { Button, InfoHint } from './ui'
import { useTranslation } from 'react-i18next'

/**
 * Which Host this device talks to. Normally nothing to set up: a tablet that opened the
 * app from the Host uses exactly that address automatically (`getAutomaticHostUrl`),
 * so the section just shows it. The manual override (a runtime setting, see the Tier-A
 * local-only-founding follow-up) is behind "Erweitert" - it is only for a device that did *not*
 * load the app from the Host - and while one is set it is shown openly with a way back
 * to automatic, because a stale override silently breaks every host call on this device.
 * Connecting a solo-founded band for the first time is BandManagementView.tsx's "Verbinden"
 * flow, which writes to this same store.
 */
export function HostUrlSettings() {
  const { t } = useTranslation('system')
  const override = useHostUrlStore((state) => state.url)
  const setUrl = useHostUrlStore((state) => state.setUrl)
  const automatic = getAutomaticHostUrl()
  const host = useCurrentHost()
  const [draft, setDraft] = useState(override ?? '')

  const effective = override || automatic
  const draftOverride = overrideForTypedUrl(draft)

  function reset() {
    setUrl(null)
    setDraft('')
  }

  // Native app (#348/#351): the address comes from pairing, there is no "automatic" one - show the
  // paired host and the hosts on the network instead of the browser's override field.
  if (pairsWithHost()) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-ink-soft">
          {override ? (
            <>
              {t('srv.pairedWith')}
              <HostName host={host} address={override.replace(/^https:\/\//, '')} />
            </>
          ) : (
            <span className="text-ink-faint">{t('srv.notPaired')}</span>
          )}
        </p>
        <NetworkHostList />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink-soft">
        {effective ? (
          <>
            {t('srv.connectedTo')}
            <HostName host={host} address={effective} />{' '}
            <span className="text-ink-faint">{override ? t('srv.manual') : t('srv.automatic')}</span>
          </>
        ) : (
          <span className="text-ink-faint">{t('srv.unknown')}</span>
        )}
      </p>

      {override && (
        <div className="flex flex-col gap-2 rounded-container border border-line bg-surface p-3 text-sm">
          <p className="text-warn">
            {t('srv.overrideWarn', { automatic: automatic ? ` (${automatic})` : '' })}
          </p>
          <Button className="self-start" onClick={reset}>
            {t('srv.reset')}
          </Button>
        </div>
      )}

      <details className="rounded-control bg-control px-3 py-2 text-sm text-ink-soft">
        <summary className="cursor-pointer select-none py-3 font-medium text-ink-muted">{t('srv.advanced')}</summary>
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <span className="text-ink-soft">{t('srv.address')}</span>
            <InfoHint
              label={t('srv.addressExplainLabel')}
              text={t('srv.addressExplain')}
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t('srv.placeholder')}
              aria-label={t('srv.addressAria')}
              className={`h-form min-w-0 flex-1 min-w-0 px-3 ${INPUT_FREE}`}
            />
            <Button className="flex-shrink-0" onClick={() => {
                setUrl(draftOverride)
                setDraft(draftOverride ?? '')
              }} disabled={draftOverride === override}>
              {t('save')}
            </Button>
          </div>
        </div>
      </details>
    </div>
  )
}

/** The host by name and kind, the address only as a detail - "192.168.178.158" alone told nobody which host it is (#1092). */
function HostName({ host, address }: { host: CurrentHost | null; address: string }) {
  const { t } = useTranslation('system')
  if (!host) return <span className="font-semibold break-all">{address}</span>
  return (
    <>
      <span className="font-semibold break-words">{host.name}</span> <span className="text-ink-faint">({t(host.kind === 'host' ? 'srv.kindHost' : 'srv.kindDevice')})</span>
      <span className="block break-all text-ink-faint">{address}</span>
    </>
  )
}
