import { useDevicesStore } from '../store/useDevicesStore'
import { useHostEpochStore } from './hostEpoch'

/** The host this device talks to, by name (#1092): a Host or one of the band's own devices (a tablet host). */
export interface CurrentHost {
  name: string
  /** `host`: a machine that registered itself as the band's host (a Headless Host, a laptop's desktop app); `device`: a band member's device. */
  kind: 'host' | 'device'
}

/**
 * Who the host is, from its id (it says so in every `/time` answer) and the band's device list (a host registers itself there, a tablet host is
 * there anyway) - so the name is the one the band sees in the device list and follows a rename. Null until the host has answered or while the
 * device list does not know it.
 */
export function useCurrentHost(): CurrentHost | null {
  const hostId = useHostEpochStore((s) => s.currentHostId)
  const host = useDevicesStore((s) => s.hosts.find((d) => d.id === hostId))
  const device = useDevicesStore((s) => s.devices.find((d) => d.id === hostId))
  if (!hostId) return null
  if (host) return { name: host.name, kind: 'host' }
  if (device) return { name: device.name, kind: 'device' }
  return null
}
