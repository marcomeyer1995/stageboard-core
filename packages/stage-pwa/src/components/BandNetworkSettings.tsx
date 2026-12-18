import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BandNetworkSchema, type BandNetwork } from 'shared-types'
import { bandNetworkDraft, bandNetworkState, type BandNetworkState } from '../lib/bandNetwork'
import { Network, type NetworkStatus } from '../lib/network'
import { stayOnWifi } from '../lib/networkStay'
import { pairsWithHost } from '../lib/native'
import { useDesktopHostStore } from '../host/desktopHost'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useDeviceInfoStore } from '../store/useDeviceInfoStore'
import { useDialogStore } from '../store/useDialogStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { Button, StatusDot, type Status } from './ui'

const DOT: Record<BandNetworkState, Status> = {
  none: 'off',
  unknown: 'off',
  makesIt: 'ok',
  outside: 'warning',
  inHostOk: 'ok',
  inHostMissing: 'warning',
}

/**
 * System → Host & devices → Band network (#1183): the one Wi-Fi the band's devices and the host meet in, and - on the app - whether
 * this device is in it and the host answers there, in plain words. An admin chooses it (a band hotspot or a router); a member joins it.
 */
export function BandNetworkSettings() {
  const { t } = useTranslation('system')
  const network = useBandSettingsStore((state) => state.settings.network)
  const settings = useBandSettingsStore((state) => state.settings)
  const save = useBandSettingsStore((state) => state.save)
  const isAdmin = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.isAdmin ?? false)
  const reachable = useDeviceInfoStore((state) => state.reachable)
  const androidHost = useAndroidHostStore((state) => state.running)
  const desktopHost = useDesktopHostStore((state) => state.running)
  const isHost = androidHost || desktopHost
  const promptFields = useDialogStore((state) => state.promptFields)
  const confirm = useDialogStore((state) => state.confirm)
  const alert = useDialogStore((state) => state.alert)
  const [status, setStatus] = useState<NetworkStatus | null>(null)
  const [joining, setJoining] = useState(false)

  // Only the apps know which Wi-Fi they are in; a browser shows the band network without a verdict.
  const app = pairsWithHost()
  useEffect(() => {
    if (!app) return
    let live = true
    const refresh = () =>
      void Network.status()
        .then((next) => live && setStatus(next))
        .catch(() => live && setStatus(null))
    refresh()
    const timer = setInterval(refresh, 5_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [app])

  const state = bandNetworkState(network, status, { reachable, isThisDevice: isHost })

  const edit = async () => {
    const draft = bandNetworkDraft(network, status)
    const answer = await promptFields(
      t('bandNet.editTitle'),
      [
        {
          key: 'kind',
          label: t('bandNet.kind'),
          type: 'radio',
          defaultValue: draft.kind,
          options: [
            { value: 'hotspot', label: t('bandNet.kindHotspot') },
            { value: 'router', label: t('bandNet.kindRouter') },
          ],
        },
        { key: 'ssid', label: t('bandNet.name'), defaultValue: draft.ssid },
        { key: 'password', label: t('bandNet.password'), defaultValue: draft.password },
      ],
      t('bandNet.save'),
    )
    if (!answer) return
    const parsed = BandNetworkSchema.safeParse({ ssid: answer.ssid ?? '', password: answer.password ?? '', kind: answer.kind })
    if (!parsed.success) {
      void alert(t('bandNet.invalid'))
      return
    }
    await save({ ...settings, network: parsed.data })
  }

  const remove = async () => {
    if (!(await confirm(t('bandNet.removeConfirm'), { confirmLabel: t('bandNet.remove'), danger: true }))) return
    const rest = { ...settings }
    delete rest.network
    await save(rest)
  }

  const join = async (target: BandNetwork) => {
    setJoining(true)
    try {
      await stayOnWifi(target.ssid, target.password)
    } catch (err) {
      void alert(t('bandNet.joinFailed', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setJoining(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {network ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
          <dt className="text-ink-muted">{t('bandNet.name')}</dt>
          <dd className="break-all font-mono text-ink">{network.ssid}</dd>
          <dt className="text-ink-muted">{t('bandNet.password')}</dt>
          <dd className="break-all font-mono text-ink">{network.password || t('bandNet.open')}</dd>
          <dt className="text-ink-muted">{t('bandNet.kind')}</dt>
          <dd className="text-ink">{t(network.kind === 'hotspot' ? 'bandNet.kindHotspot' : 'bandNet.kindRouter')}</dd>
        </dl>
      ) : (
        <p className="text-base text-ink-soft">{t('bandNet.noneYet')}</p>
      )}

      {state !== 'none' && state !== 'unknown' && (
        <div className="flex items-start gap-2" data-testid="band-net-state">
          <span className="pt-1.5">
            <StatusDot status={DOT[state]} />
          </span>
          <p className="text-base text-ink">{t(`bandNet.state.${state}`)}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {network && state === 'outside' && status?.canJoin && (
          <Button variant="primary" disabled={joining} onClick={() => void join(network)}>
            {joining ? t('bandNet.joining') : t('bandNet.join')}
          </Button>
        )}
        {isAdmin && <Button onClick={() => void edit()}>{network ? t('bandNet.change') : t('bandNet.choose')}</Button>}
        {isAdmin && network && <Button onClick={() => void remove()}>{t('bandNet.remove')}</Button>}
      </div>
      {!isAdmin && <p className="text-sm text-ink-faint">{t('bandNet.adminOnly')}</p>}
    </div>
  )
}
