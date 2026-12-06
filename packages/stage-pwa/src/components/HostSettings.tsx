import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { startAndroidHost, stopAndroidHost } from '../host/localHost'
import { desktopHost, isDesktopApp, type DesktopHostStatus } from '../lib/native'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { Button } from './ui'

/**
 * "This device as a host" (docs/25): the same switch on the Android tablet and in the desktop app (#780) - the desktop app's tray
 * offers it too. On the tablet the switch starts the native web server, which waits as the band's **backup** and takes over when the
 * primary stays away (#947, docs/25 §6g); on a computer it starts node-host. Native and desktop app only; the pages hide it elsewhere.
 */
export function HostSettings() {
  return isDesktopApp() ? <DesktopHostSettings /> : <AndroidHostSettings />
}

/** The part both show: what it does, the switch, why it failed, and the address the band's devices reach it at. */
function HostSwitch({ running, url, error, onToggle, children }: { running: boolean; url: string | null; error: string | null; onToggle: () => Promise<void>; children?: ReactNode }) {
  const { t } = useTranslation('system')
  const [busy, setBusy] = useState(false)
  const toggle = async () => {
    setBusy(true)
    try {
      await onToggle()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-ink-muted">{t('server.hostInfo')}</p>
      <Button disabled={busy} onClick={() => void toggle()}>
        {running ? t('server.hostStop') : t('server.hostStart')}
      </Button>
      {error !== null && <p className="text-sm text-danger">{error}</p>}
      {running && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-muted">{t('server.hostAddress')}</dt>
          <dd className="text-ink">{url ?? '–'}</dd>
          {children}
        </dl>
      )}
    </div>
  )
}

function DesktopHostSettings() {
  const [status, setStatus] = useState<DesktopHostStatus>({ running: false, url: null })
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const thisHost = desktopHost()
    if (!thisHost) return
    void thisHost.status().then(setStatus).catch(() => undefined)
    // Switched from the tray, or the host stopped by itself.
    return thisHost.onChange(setStatus)
  }, [])
  const toggle = async () => {
    const thisHost = desktopHost()
    if (!thisHost) return
    const next = await thisHost.set(!status.running)
    setStatus({ running: next.running, url: next.url })
    setError(next.error)
  }
  return <HostSwitch running={status.running} url={status.url} error={error} onToggle={toggle} />
}

function AndroidHostSettings() {
  const { t } = useTranslation('system')
  const status = useAndroidHostStore()
  const toggle = () => (status.running ? stopAndroidHost() : startAndroidHost())
  const lease = status.lease
  return (
    <HostSwitch running={status.running} url={status.url} error={status.error} onToggle={toggle}>
      <dt className="text-ink-muted">{t('server.hostEpoch')}</dt>
      <dd className="text-ink">{status.epoch}</dd>
      <dt className="text-ink-muted">{t('server.hostRole')}</dt>
      <dd className="text-ink">
        {status.priority === null ? t('server.hostNotListed') : status.outdated ? t('server.hostOutdated') : status.priority === 1 ? t('server.hostPrimary') : status.active ? t('server.hostActive') : t('server.hostBackup')}
      </dd>
      <dt className="text-ink-muted">{t('server.hostLease')}</dt>
      <dd className="text-ink">
        {lease === null
          ? t('server.hostNoLease')
          : lease.alive
            ? t('server.hostLeaseAlive', { host: lease.hostId, epoch: lease.epoch })
            : t('server.hostLeaseSilent', { seconds: (lease.silentForMs / 1000).toFixed(0) })}
      </dd>
    </HostSwitch>
  )
}
