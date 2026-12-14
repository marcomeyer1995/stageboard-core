import { announcementFromTxt, announcementTxt, bandTag, type DeviceAnnouncement } from 'shared-types'
import type { HeardDevice } from './devicesNearbyList'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { create } from 'zustand'
import { getDeviceId } from './deviceId'
import { APP_VERSION_CODE, isNativeApp } from './native'
import { rememberedDeviceName } from './ownDeviceName'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { androidHostIdentity } from '../host/localHost'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

/**
 * The devices around (#1131, docs/39 layer 2): every open app announces itself (`_sbdevice._tcp`, shared-types `deviceAnnouncement.ts`)
 * and hears the others. Where announcements do not get through - a network that blocks multicast, a browser tab - the host's list of
 * the band devices signed in with it (device info) fills in. A device heard here is not put on the stage map by itself (docs/39 §5.2):
 * a device of the band is there already; one that is not is only shown, to join the usual way.
 */

interface NearbyState {
  heard: Record<string, HeardDevice>
  /** When this device started listening - null where it cannot (a browser tab). */
  listeningSince: number | null
}

export const useNearbyStore = create<NearbyState>(() => ({ heard: {}, listeningSince: null }))

interface DeviceNearbyPlugin {
  announce(options: { name: string; txt: Record<string, string> }): Promise<void>
  stopAnnouncing(): Promise<void>
  watch(): Promise<void>
  unwatch(): Promise<void>
  addListener(event: 'device', listener: (found: { service: string; address: string | null; txt: Record<string, string> }) => void): Promise<PluginListenerHandle>
  addListener(event: 'lost', listener: (lost: { service: string }) => void): Promise<PluginListenerHandle>
}

const DeviceNearby = registerPlugin<DeviceNearbyPlugin>('DeviceNearby')

/** What this device says about itself. */
async function ownAnnouncement(): Promise<DeviceAnnouncement> {
  const { workspaces, activeWorkspaceId } = useWorkspaceStore.getState()
  const host = useAndroidHostStore.getState()
  const role = !host.running ? null : host.active || host.priority === 1 ? 'host' : host.priority === 2 ? 'backup' : null
  // Offered as a possible host only while its owner lets it (#1132), with what the map needs to name it: port and certificate.
  const mayHost = useMayHostStore.getState().mayHost
  const identity = mayHost ? await androidHostIdentity() : null
  return {
    id: getDeviceId(),
    name: rememberedDeviceName() ?? 'StageBoard',
    version: APP_VERSION_CODE,
    // MIDI where the WebView has it.
    capabilities: [...(identity ? ['host'] : []), ...(typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator ? ['midi'] : [])],
    role: role && activeWorkspaceId ? role : null,
    roleBand: role && activeWorkspaceId ? await bandTag(activeWorkspaceId) : null,
    bands: await Promise.all(workspaces.slice(0, 16).map((w) => bandTag(w.id))),
    hostPort: identity?.port ?? null,
    fingerprint: identity?.fingerprint ?? null,
  }
}

let started = false

/** Starts announcing and listening, once per app run (native Android app only; a browser tab relies on the host's list). */
export async function startDevicesNearby(): Promise<void> {
  if (started || !isNativeApp()) return
  started = true
  let last = ''
  const announce = async () => {
    const a = await ownAnnouncement()
    const txt = announcementTxt(a)
    const key = JSON.stringify(txt)
    if (key === last) return
    last = key
    await DeviceNearby.announce({ name: `${a.name.replace(/\./g, ' ').slice(0, 40)} ${a.id.slice(0, 6)}`, txt }).catch(() => {
      // Not announced (no network yet): try again shortly.
      last = ''
      setTimeout(() => void announce(), 10_000)
    })
  }
  await announce()
  // The announcement follows the bands and the host role; NSD cannot change a TXT in place, so a change announces anew.
  useWorkspaceStore.subscribe(() => void announce())
  useAndroidHostStore.subscribe(() => void announce())
  useMayHostStore.subscribe(() => void announce())

  await DeviceNearby.addListener('device', (found) => {
    const announcement = announcementFromTxt(found.txt)
    if (!announcement) return
    useNearbyStore.setState((state) => {
      // One entry per device: a re-announcement under a new instance name replaces the old one.
      const heard = Object.fromEntries(Object.entries(state.heard).filter(([, h]) => h.announcement.id !== announcement.id))
      heard[found.service] = { announcement, address: found.address, service: found.service, heardAt: Date.now() }
      return { heard }
    })
  })
  await DeviceNearby.addListener('lost', ({ service }) => {
    useNearbyStore.setState((state) => {
      const heard = { ...state.heard }
      delete heard[service]
      return { heard }
    })
  })
  await DeviceNearby.watch()
    .then(() => useNearbyStore.setState({ listeningSince: Date.now() }))
    .catch(() => undefined)
}
