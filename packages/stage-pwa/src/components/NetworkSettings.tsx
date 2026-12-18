import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Network, wifiQrText, type BandHotspot, type NearbyNetwork, type NetworkStatus } from '../lib/network'
import { leaveStay, stayOnEthernet, stayOnWifi, useNetworkStayStore } from '../lib/networkStay'
import { renderQrCode } from '../lib/qrCode'
import { isDesktopApp } from '../lib/native'
import { useDialogStore } from '../store/useDialogStore'
import { Button, ListRow } from './ui'

const BARS = ['○○○○', '●○○○', '●●○○', '●●●○', '●●●●']

/**
 * The network, inside the app (#1133, docs/39 layer 1): what this device is connected to, the Wi-Fi networks around, a hotspot for the
 * band - its name and password as a QR code the other devices' cameras join from - and joining such a hotspot so the app stays on it
 * (#1087). Android: connecting goes through the system's Wi-Fi panel, the hotspot is the local-only one (a new name each time). Desktop
 * app: tapping a network joins it, the hotspot keeps its name and password (Windows, Linux; a Mac opens none).
 */
export function NetworkSettings() {
  const { t } = useTranslation('system')
  const promptFields = useDialogStore((state) => state.promptFields)
  const [status, setStatus] = useState<NetworkStatus | null>(null)
  const [networks, setNetworks] = useState<NearbyNetwork[] | null>(null)
  const [busy, setBusy] = useState<'scan' | 'hotspot' | 'join' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [joiningTo, setJoiningTo] = useState<string | null>(null)

  // One status question at a time: on a computer it runs the system's tools and can take seconds.
  const asking = useRef(false)
  const refresh = useCallback(() => {
    if (asking.current) return
    asking.current = true
    void Network.status()
      .then(setStatus)
      .catch(() => setStatus(null))
      .finally(() => {
        asking.current = false
      })
  }, [])
  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 5_000)
    const stopped = Network.addListener('hotspotStopped', refresh)
    const lost = Network.addListener('joinedLost', refresh)
    return () => {
      clearInterval(timer)
      void stopped.then((h) => h.remove())
      void lost.then((h) => h.remove())
    }
  }, [refresh])

  const hotspot = status?.hotspot
  useEffect(() => {
    let live = true
    if (hotspot) void renderQrCode(wifiQrText(hotspot)).then((url) => live && setQr(url))
    else setQr(null)
    return () => {
      live = false
    }
  }, [hotspot?.ssid, hotspot?.password]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Why a native call failed, in words: the permission, a device without a hotspot, anything else as it came. */
  const reason = (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    if (message === 'permission') return t('network.noPermission')
    if (message.endsWith('no Wi-Fi')) return t('network.noWifi')
    if (message.startsWith('hotspot failed')) return isDesktopApp() ? t('network.hotspotFailedDesktop', { detail: message.replace(/^hotspot failed:?\s*/, '') }) : t('network.hotspotFailed')
    return message
  }

  const run = async (what: 'scan' | 'hotspot' | 'join', action: () => Promise<void>) => {
    setBusy(what)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(reason(err))
    } finally {
      setBusy(null)
      refresh()
    }
  }

  const scan = () => run('scan', async () => setNetworks((await Network.scan()).networks))
  const openHotspot = () => run('hotspot', async () => void (await Network.startHotspot()))
  const closeHotspot = () => run('hotspot', () => Network.stopHotspot())
  /** A network from the list (desktop app): its password when it has one, then the computer joins it. */
  const joinListed = async (network: NearbyNetwork) => {
    let password = ''
    if (network.secure) {
      const answer = await promptFields(t('network.joinNetworkTitle', { ssid: network.ssid }), [{ key: 'password', label: t('network.joinPassword'), type: 'password' }], t('network.joinSubmit'))
      if (!answer) return
      password = answer.password ?? ''
    }
    setJoiningTo(network.ssid)
    await run('join', () => Network.join({ ssid: network.ssid, password }))
    setJoiningTo(null)
  }
  const join = async () => {
    const answer = await promptFields(
      t('network.joinTitle'),
      [
        { key: 'ssid', label: t('network.joinName') },
        { key: 'password', label: t('network.joinPassword'), type: 'password' },
      ],
      t('network.joinSubmit'),
    )
    if (!answer?.ssid?.trim()) return
    await run('join', () => stayOnWifi(answer.ssid!.trim(), answer.password ?? ''))
  }
  const stay = useNetworkStayStore((state) => state.choice)

  return (
    <div className="flex flex-col gap-4">
      <p className="text-base text-ink">{describe(status, t)}</p>
      {stay && (
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-base ${status?.stayBound === false ? 'text-warn' : 'text-ink-soft'}`}>
            {stay.kind === 'ethernet'
              ? t(status?.stayBound === false ? 'network.stayEthernetGone' : 'network.stayEthernet')
              : t(status?.stayBound === false ? 'network.joinedGone' : 'network.joined', { ssid: stay.ssid })}
          </span>
          <Button onClick={() => void run('join', leaveStay)}>{t('network.leave')}</Button>
        </div>
      )}
      {!stay && status?.ethernetAvailable && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-base text-ink-soft">{t('network.ethernetThere')}</span>
          <Button disabled={busy !== null} onClick={() => void run('join', stayOnEthernet)}>
            {t('network.stayOnEthernet')}
          </Button>
        </div>
      )}
      {error !== null && <p className="text-base text-danger">{error}</p>}
      {status && !status.locationOn && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-base text-warn">{t('network.locationOff')}</p>
          <Button onClick={() => void Network.openLocationSettings()}>{t('network.locationSettings')}</Button>
        </div>
      )}

      {/* A computer without Wi-Fi has nothing to list. */}
      {status?.canScan !== false && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy !== null} onClick={() => void scan()}>
              {busy === 'scan' ? t('network.scanning') : t('network.scan')}
            </Button>
            <Button onClick={() => void Network.openWifiPanel()}>{t('network.wifiPanel')}</Button>
          </div>
          {networks !== null &&
            (networks.length === 0 ? (
              <p className="text-base text-ink-muted">{t('network.none')}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {networks.map((n) => (
                  <li key={n.ssid}>
                    {/* On Android connecting goes through the system's panel - the app cannot do it without the person's confirmation. */}
                    <ListRow
                      title={n.ssid}
                      subtitle={n.ssid === status?.ssid ? t('network.current') : joiningTo === n.ssid ? t('network.joining') : undefined}
                      onClick={() => void (status?.joinFromList ? (n.ssid === status.ssid ? undefined : joinListed(n)) : Network.openWifiPanel())}
                      trailing={
                        <span className="font-mono text-base text-ink-soft" aria-label={t('network.signalLabel', { bars: n.signal })}>
                          {BARS[Math.max(0, Math.min(4, n.signal))]}
                          {n.secure ? ' 🔒' : ''}
                        </span>
                      }
                    />
                  </li>
                ))}
              </ul>
            ))}
        </>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <p className="text-base font-semibold text-ink">{t('network.hotspot')}</p>
        <p className="text-base text-ink-soft">{t(status?.hotspotSupport !== 'none' ? 'network.hotspotInfoFixed' : isDesktopApp() ? 'network.hotspotNone' : 'network.hotspotFailed')}</p>
        {hotspot ? (
          <HotspotCard hotspot={hotspot} qr={qr} onClose={() => void closeHotspot()} busy={busy !== null} />
        ) : (
          <div className="flex flex-wrap gap-2">
            {status?.hotspotSupport !== 'none' && (
              <Button variant="primary" disabled={busy !== null} onClick={() => void openHotspot()}>
                {busy === 'hotspot' ? t('network.hotspotOpening') : t('network.hotspotOpen')}
              </Button>
            )}
            {status?.canJoin && (
              <Button disabled={busy !== null} onClick={() => void join()}>
                {t('network.join')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function HotspotCard({ hotspot, qr, onClose, busy }: { hotspot: BandHotspot; qr: string | null; onClose: () => void; busy: boolean }) {
  const { t } = useTranslation('system')
  return (
    <div className="flex flex-col items-start gap-3">
      {qr && <img src={qr} alt={t('network.qrAlt')} className="h-64 w-64 rounded-control" />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
        <dt className="text-ink-muted">{t('network.hotspotName')}</dt>
        <dd className="font-mono text-ink">{hotspot.ssid}</dd>
        <dt className="text-ink-muted">{t('network.hotspotPassword')}</dt>
        <dd className="font-mono text-ink">{hotspot.password}</dd>
      </dl>
      <p className="text-base text-ink-soft">{t('network.hotspotScan')}</p>
      <Button disabled={busy} onClick={onClose}>
        {t('network.hotspotClose')}
      </Button>
    </div>
  )
}

/** One line: what this device is on. */
function describe(status: NetworkStatus | null, t: TFunction<'system'>): string {
  if (!status) return t('network.unknown')
  const internet = status.internet ? t('network.internet') : t('network.noInternet')
  if (status.transport === 'ethernet') return `${t('network.cable')} · ${internet}`
  if (status.transport === 'wifi') {
    const name = status.ssid ? t('network.wifiNamed', { ssid: status.ssid }) : t(status.permitted ? 'network.wifiUnnamed' : 'network.wifiHidden')
    return `${name} · ${t('network.signal')} ${BARS[status.signal ?? 0]} · ${internet}`
  }
  if (status.transport === 'cellular') return `${t('network.cellular')} · ${internet}`
  if (status.transport === 'other') return `${t('network.other')} · ${internet}`
  if (status.hotspot) return t('network.onlyHotspot')
  return status.wifiOn ? t('network.noNetwork') : t('network.wifiOff')
}
