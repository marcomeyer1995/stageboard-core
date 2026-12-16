import i18n from '../i18n'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HEALTH_TIMEOUT_MS, type CapabilityId } from 'shared-types'
import { Dialog } from '../components/ui'
import { FOCUS, HOVER, SIZE } from '../components/ui/styles'
import { useShowPart } from '../lib/widgetParts'
import { healthStateOf, type CapabilityDetail, type HealthState } from '../lib/capabilities'
import { useCapabilityDetails } from '../lib/useCapabilities'
import { useContentFontSize } from '../lib/useContentFontSize'
import { useNow } from '../lib/useNow'
import { useClockSyncStore } from '../store/useClockSyncStore'
import type { ContentFontSizeConfig } from './contentFontSizeConfig'

const STATE_LABEL: Record<HealthState, string> = {
  get online() {
    return i18n.t('widgets:health.online')
  },
  get 'not-connected'() {
    return i18n.t('widgets:health.notConnected')
  },
  get error() {
    return i18n.t('widgets:health.error')
  },
}

/** Red only for a fault the add-on reports itself; grey when it is just not there (Marco, 2026-12-16, #1148). */
const STATE_DOT: Record<HealthState, string> = {
  online: 'bg-ok',
  'not-connected': 'bg-control-strong-hover',
  error: 'bg-danger',
}

/** Above this spread between the last few synced offsets (useClockSyncStore's `driftMs`),
 * flag amber - the offset is genuinely moving, not just one noisy burst. Picked from real
 * device data (#31 follow-up, live on home WiFi): a stable sync's offset moved 1-8ms between
 * consecutive bursts even while that burst's own RTT spread swung into the hundreds of ms, so
 * 15ms is clearly above normal per-sync noise without being so tight it flags on nothing. Not
 * derived from a spec - docs/00 §4 targets sub-5ms *execution*, not a hard bound on sync
 * drift itself (the ahead-of-time dispatch buffer is what actually protects execution). */
const DRIFT_WARN_THRESHOLD_MS = 15

/**
 * The "Cockpit-Dashboard" traffic-light overview from docs/08 Use Case 3.1 - every
 * capability the band's installed plugins provide, at a glance, plus this tablet's own
 * NTP-style clock sync to the Host (#31, docs/00 §4) - not a plugin capability, but
 * the same kind of "can I trust this system status" question. Crew/tech-facing (see
 * relevantRoles in registry.tsx), used during setup/soundcheck, not something a
 * performing musician needs cluttering their own Station.
 */
export function SystemHealthWidget({ config }: { config: ContentFontSizeConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showPlugins = useShowPart('plugins')
  const showSync = useShowPart('sync')
  const capabilities = useCapabilityDetails()
  const entries = [...capabilities.entries()]
  // The capability whose sheet is open - its detail is read live, so the sheet follows a change.
  const [open, setOpen] = useState<CapabilityId | null>(null)
  const openDetail = open ? capabilities.get(open) : undefined
  const { offsetMs, driftMs, lastSyncedAt } = useClockSyncStore()
  const now = useNow()
  const fontSize = useContentFontSize(config)

  return (
    <div className="flex h-full flex-col gap-1 overflow-y-auto text-ink-soft" style={{ fontSize }}>
      {showPlugins && <p className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('health.caption')}</p>}
      {showPlugins && entries.length === 0 && <p className="text-ink-faint">{t('health.none')}</p>}
      {showPlugins && entries.map(([capability, detail]) => {
        const state = healthStateOf(detail.reason)
        return (
          <button
            key={capability}
            type="button"
            onClick={() => setOpen(capability)}
            className={`flex w-full flex-shrink-0 items-center justify-between gap-2 rounded-control bg-control text-left ${SIZE.widget} ${HOVER} ${FOCUS}`}
          >
            <span className="min-w-0 break-words text-ink">{capability}</span>
            <span className="flex flex-shrink-0 items-center gap-[0.4em]">
              <span className={`inline-block rounded-full ${STATE_DOT[state]}`} style={{ width: '0.5em', height: '0.5em' }} />
              {STATE_LABEL[state]}
            </span>
          </button>
        )
      })}
      {openDetail && open && <CapabilityStatusSheet capability={open} detail={openDetail} onClose={() => setOpen(null)} />}

      {showSync && (
      <>
      <p className="mt-2 text-xs font-bold uppercase tracking-widest text-ink-faint">{t('health.clock')}</p>
      <div className="flex items-center justify-between gap-2 rounded-control bg-control px-2 py-1">
        <span className="text-ink">{t('health.server')}</span>
        {lastSyncedAt === null ? (
          <span className="flex items-center gap-[0.4em]">
            <span className="inline-block rounded-full bg-control-strong-hover" style={{ width: '0.5em', height: '0.5em' }} />
            {t('health.notYet')}
          </span>
        ) : (
          <span className="flex items-center gap-[0.4em]">
            <span
              className={`inline-block rounded-full ${
                driftMs !== null && driftMs > DRIFT_WARN_THRESHOLD_MS ? 'bg-warn' : 'bg-ok'
              }`}
              style={{ width: '0.5em', height: '0.5em' }}
            />
            {t('health.detail', { offset: `${offsetMs >= 0 ? '+' : ''}${Math.round(offsetMs)}`, drift: driftMs === null ? '?' : Math.round(driftMs), s: Math.max(0, Math.round((now - lastSyncedAt) / 1000)) })}
          </span>
        )}
      </div>
      </>
      )}
    </div>
  )
}

/**
 * What a System status entry means, in plain words (#1148 step A): the state, why, and what the
 * widgets that need it do meanwhile. The way to fix it (stage map / add-on page) is step B.
 */
export function CapabilityStatusSheet({ capability, detail, onClose }: { capability: CapabilityId; detail: CapabilityDetail; onClose: () => void }) {
  const { t } = useTranslation('widgets')
  const state = healthStateOf(detail.reason)
  return (
    <Dialog title={capability} onClose={onClose} size="s">
      <p className="flex items-center gap-2 text-lg font-bold text-ink">
        <span className={`inline-block h-3 w-3 flex-shrink-0 rounded-full ${STATE_DOT[state]}`} />
        {STATE_LABEL[state]}
      </p>
      <p className="text-base text-ink">
        {t(`health.reason.${detail.reason}`, { addon: detail.pluginName, seconds: Math.round(HEALTH_TIMEOUT_MS / 1000) })}
      </p>
      <p className="text-base text-ink-soft">{t(`health.meaning.${state}`)}</p>
    </Dialog>
  )
}
