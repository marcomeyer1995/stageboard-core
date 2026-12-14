import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { desktopHost, isDesktopApp, type DesktopHostStatus } from '../lib/native'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useDialogStore } from '../store/useDialogStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { Button, Switch } from './ui'

/**
 * "This device as a host" (docs/25, docs/39). On the Android tablet there is no Start/Stop (#1132): the role is chosen on the stage
 * map and the device takes it by itself; here is only the opt-out "may become host" and what the running host reports. The desktop
 * app (#780) still has its switch, the tray offers it too - it starts node-host. Native and desktop app only; the pages hide it elsewhere.
 */
export function HostSettings() {
  return isDesktopApp() ? <DesktopHostSettings /> : <AndroidHostSettings />
}

/** The desktop app's switch: what it does, Start/Stop, why it failed, and the address the band's devices reach it at. */
function HostSwitch({ running, url, error, onToggle }: { running: boolean; url: string | null; error: string | null; onToggle: () => Promise<void> }) {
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
  const mayHost = useMayHostStore((state) => state.mayHost)
  const setMayHost = useMayHostStore((state) => state.setMayHost)
  const confirm = useDialogStore((state) => state.confirm)
  const change = async (next: boolean) => {
    // Switching off while this device is host or backup stops it at once - the band then needs another host.
    if (!next && status.running && !(await confirm(t('server.mayHostOffConfirm'), { confirmLabel: t('server.mayHostOffLabel'), danger: true }))) return
    setMayHost(next)
  }
  const lease = status.lease
  return (
    <div className="flex flex-col gap-2">
      <Switch label={t('server.mayHost')} description={t('server.mayHostInfo')} checked={mayHost} onChange={(next) => void change(next)} />
      {status.error !== null && <p className="text-sm text-danger">{status.error}</p>}
      {status.running && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-muted">{t('server.hostAddress')}</dt>
          <dd className="text-ink">{status.url ?? '–'}</dd>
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
        </dl>
      )}
    </div>
  )
}
