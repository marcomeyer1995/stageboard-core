import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, StatusDot } from '../components/ui'
import { FOCUS, HOVER, SIZE } from '../components/ui/styles'
import { useShowPart } from '../lib/widgetParts'
import type { LiveStatus } from '../lib/stageLive'
import { isSystemNote, type StatusNote, type SystemStatus, type SystemStatusEntry } from '../lib/systemStatus'
import { useContentFontSize } from '../lib/useContentFontSize'
import { useLiveNoteText } from '../lib/useLiveNoteText'
import { useNow } from '../lib/useNow'
import { useSystemStatus } from '../lib/useSystemStatus'
import { useClockSyncStore } from '../store/useClockSyncStore'
import type { ContentFontSizeConfig } from './contentFontSizeConfig'

/** As StatusDot (docs/15): red only for faults, grey where a device is not there or not connected. */
const DOT: Record<LiveStatus, string> = { ok: 'bg-ok', warning: 'bg-warn', error: 'bg-danger', off: 'bg-control-strong' }
const TONE: Record<LiveStatus, string> = { error: 'text-danger', warning: 'text-warn', ok: '', off: 'text-ink-muted' }
const ROW = `flex w-full flex-shrink-0 items-center gap-[0.5em] rounded-control bg-control text-left ${SIZE.widget} ${HOVER} ${FOCUS}`

function Dot({ status }: { status: LiveStatus }) {
  return <span className={`inline-block flex-shrink-0 rounded-full ${DOT[status]}`} style={{ width: '0.6em', height: '0.6em' }} />
}

/** A finding in words: the stage map's own (LiveNote) or the System status' (Master, add-on). */
function useNoteText(): (note: StatusNote) => string {
  const { t } = useTranslation('widgets')
  const liveText = useLiveNoteText()
  return (note) =>
    isSystemNote(note) ? t(`health.note.${note.key}`, { name: note.name ?? '' }) : liveText(note)
}

/** The weightiest finding of an entry - the one the widget names. */
function mainNote(entry: SystemStatusEntry): StatusNote | undefined {
  return entry.notes.find((n) => n.status === entry.status) ?? entry.notes[0]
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
 * The "Cockpit-Dashboard" from docs/08 Use Case 3.1, for the technician at the gig (#1148): where it is stuck. It is a
 * view of the stage map's live layer (docs/31 §9 - the map is the master) for the setup the Gig goes by: only what is
 * wrong, else "Alles da"; a tap opens the full list. Plus this tablet's clock sync to the Host (#31). Crew-facing (see
 * relevantRoles in registry.tsx).
 */
export function SystemHealthWidget({ config }: { config: ContentFontSizeConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showDevices = useShowPart('devices')
  const showSync = useShowPart('sync')
  const { offsetMs, driftMs, lastSyncedAt } = useClockSyncStore()
  const now = useNow()
  const fontSize = useContentFontSize(config)

  return (
    <div className="flex h-full flex-col gap-1 overflow-y-auto text-ink-soft" style={{ fontSize }}>
      {showDevices && <DeviceStatus />}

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

/** The devices' part: a summary line and the exceptions; the full list in a sheet. Mounted only while shown, so the
 * live layer asks the devices only then. */
function DeviceStatus() {
  const { t } = useTranslation('widgets')
  const status = useSystemStatus()
  const noteText = useNoteText()
  const [open, setOpen] = useState(false)
  const nameOf = (entry: SystemStatusEntry) => (entry.group === 'master' ? t('health.master') : entry.name)
  const summaryStatus: LiveStatus = status.faults > 0 ? 'error' : status.warnings > 0 ? 'warning' : 'ok'

  return (
    <>
      <p className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('health.caption')}</p>
      {status.noSetup ? (
        <p className="text-ink-faint">{t('health.noSetup')}</p>
      ) : status.loading ? (
        <p className="text-ink-faint">{t('health.loading')}</p>
      ) : (
        <>
          <button type="button" onClick={() => setOpen(true)} className={ROW}>
            <Dot status={summaryStatus} />
            <span className="min-w-0 flex-1 text-ink">
              {summaryStatus === 'ok' ? t('health.allGood', { count: status.devices }) : [status.faults > 0 && t('health.faults', { count: status.faults }), status.warnings > 0 && t('health.warnings', { count: status.warnings })].filter(Boolean).join(' · ')}
            </span>
          </button>
          {status.exceptions.map((entry) => {
            const note = mainNote(entry)
            return (
              <button key={entry.id} type="button" onClick={() => setOpen(true)} className={ROW}>
                <Dot status={entry.status} />
                <span className="min-w-0 flex-1 break-words">
                  <span className="font-semibold text-ink">{nameOf(entry)}</span>
                  {note && <span className={TONE[note.status]}>{` · ${noteText(note)}`}</span>}
                </span>
              </button>
            )
          })}
        </>
      )}
      {open && <SystemStatusSheet status={status} nameOf={nameOf} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Everything the System status knows, faults first, each with all its findings in plain words. */
export function SystemStatusSheet({ status, nameOf, onClose }: { status: SystemStatus; nameOf: (entry: SystemStatusEntry) => string; onClose: () => void }) {
  const { t } = useTranslation('widgets')
  const noteText = useNoteText()
  return (
    <Dialog title={t('health.sheetTitle')} onClose={onClose} size="m">
      <ul className="flex flex-col gap-3">
        {status.entries.map((entry) => (
          <li key={entry.id} className="flex items-start gap-2 text-base">
            <span className="mt-1.5">
              <StatusDot status={entry.status} />
            </span>
            <span className="min-w-0 flex-1 break-words">
              <span className="font-semibold text-ink">{nameOf(entry)}</span>
              {entry.notes.map((note, i) => (
                <span key={i} className={TONE[note.status] || 'text-ink-soft'}>
                  {' · '}
                  {noteText(note)}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-base text-ink-muted">{t('health.legend')}</p>
    </Dialog>
  )
}
