import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bandTag } from 'shared-types'
import { useNearbyStore } from '../lib/devicesNearby'
import { blockedDevices, nearbyDevices } from '../lib/devicesNearbyList'
import { getDeviceId } from '../lib/deviceId'
import { useDeviceInfoStore } from '../store/useDeviceInfoStore'
import { useDevicesStore } from '../store/useDevicesStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { Badge } from './ui'

/**
 * "Devices nearby" on the stage map (#1131, docs/39 layer 2): what this device hears on the network, plus the band devices signed in
 * with the host. The band's devices are on the map already; one that is not in the band is shown greyed, to join with the band code or
 * QR code (docs/39 §5.2, option 2). A hint that the network keeps devices apart only on evidence - a solo musician never sees one.
 */
export function NearbyDevices() {
  const { t } = useTranslation('hardware')
  const heard = useNearbyStore((state) => state.heard)
  const listeningSince = useNearbyStore((state) => state.listeningSince)
  const devices = useDevicesStore((state) => state.devices)
  const deviceInfo = useDeviceInfoStore((state) => state.deviceInfo.devices)
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const [tag, setTag] = useState<string | null>(null)
  // Re-read every few seconds: "signed in" and the evidence for a hint depend on the time.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    let current = true
    if (activeWorkspaceId) void bandTag(activeWorkspaceId).then((next) => current && setTag(next))
    else setTag(null)
    return () => {
      current = false
    }
  }, [activeWorkspaceId])

  const nearby = useMemo(
    () =>
      nearbyDevices({
        heard: Object.values(heard),
        ownId: getDeviceId(),
        bandTag: tag,
        bandDevices: new Map(devices.map((d) => [d.id, d.name])),
        signedIn: deviceInfo,
        now,
      }),
    [heard, tag, devices, deviceInfo, now],
  )
  const native = useMemo(() => new Set(Object.entries(deviceInfo).filter(([, d]) => d.environment === 'native').map(([id]) => id)), [deviceInfo])
  const blocked = blockedDevices({ listeningSince, now, nearby, native })

  return (
    <div className="flex flex-col gap-2">
      <span className="text-base font-semibold">{t('nearby.title')}</span>
      {nearby.length === 0 && <span className="text-base text-ink-muted">{t('nearby.none')}</span>}
      {nearby.map((d) => (
        <div key={d.id} className={`flex flex-col gap-1 ${d.inBand ? '' : 'opacity-60'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base text-ink">{d.name}</span>
            {d.role && <Badge tone="accent">{t(d.role === 'host' ? 'nearby.host' : 'nearby.backup')}</Badge>}
            {d.inBand && d.capabilities.includes('host') && !d.role && <Badge>{t('nearby.canHost')}</Badge>}
          </div>
          {!d.inBand && <span className="text-sm text-ink-muted">{t('nearby.notInBand')}</span>}
        </div>
      ))}
      {blocked.length > 0 && <p className="text-base text-warn">{t('nearby.blocked', { names: blocked.map((d) => d.name).join(', ') })}</p>}
    </div>
  )
}
