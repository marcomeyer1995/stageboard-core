import { useTranslation } from 'react-i18next'
import { isDesktopApp } from '../lib/native'
import { useDesktopHostStore } from '../host/desktopHost'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useDialogStore } from '../store/useDialogStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { Switch } from './ui'

/**
 * "This device as a host" (docs/25, docs/39). There is no Start/Stop (#1132): the role is chosen on the stage map and the device takes
 * it by itself - the tablet and the desktop app alike. Here is only the opt-out "may become host" and what the running host reports.
 * Native and desktop app only; the pages hide it elsewhere.
 */
export function HostSettings() {
  return isDesktopApp() ? <DesktopHostSettings /> : <AndroidHostSettings />
}

/** "May become host", asking first when switching it off stops a running host or backup. */
function MayHostSwitch({ running }: { running: boolean }) {
  const { t } = useTranslation('system')
  const mayHost = useMayHostStore((state) => state.mayHost)
  const setMayHost = useMayHostStore((state) => state.setMayHost)
  const confirm = useDialogStore((state) => state.confirm)
  const change = async (next: boolean) => {
    // Switching off while this device is host or backup stops it at once - the band then needs another host.
    if (!next && running && !(await confirm(t('server.mayHostOffConfirm'), { confirmLabel: t('server.mayHostOffLabel'), danger: true }))) return
    setMayHost(next)
  }
  return <Switch label={t('server.mayHost')} description={t('server.mayHostInfo')} checked={mayHost} onChange={(next) => void change(next)} />
}

/** The desktop app's node-host (#780): the switch, why it failed, and the address the band's devices reach it at. */
function DesktopHostSettings() {
  const { t } = useTranslation('system')
  const status = useDesktopHostStore()
  return (
    <div className="flex flex-col gap-2">
      <MayHostSwitch running={status.running} />
      {status.error !== null && <p className="text-sm text-danger">{status.error}</p>}
      {status.running && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-muted">{t('server.hostAddress')}</dt>
          <dd className="text-ink">{status.url ?? '–'}</dd>
        </dl>
      )}
    </div>
  )
}

function AndroidHostSettings() {
  const { t } = useTranslation('system')
  const status = useAndroidHostStore()
  const lease = status.lease
  return (
    <div className="flex flex-col gap-2">
      <MayHostSwitch running={status.running} />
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
