import { announcementFromTxt, announcementTxt, bandTag, type DeviceAnnouncement } from 'shared-types'
import type { HeardDevice } from './devicesNearbyList'
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { create } from 'zustand'
import { getDeviceId } from './deviceId'
import { APP_VERSION_CODE, desktopNearby, isNativeApp, type DesktopBridge } from './native'
import { rememberedDeviceName } from './ownDeviceName'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { androidHostIdentity } from '../host/localHost'
import { desktopHostIdentity, useDesktopHostStore } from '../host/desktopHost'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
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

type Found = { service: string; address: string | null; txt: Record<string, string> }

/** Where announcing and listening happen: the Android plugin, or the desktop app's main process (same calls, docs/39). */
interface NearbyTransport {
  announce(options: { name: string; txt: Record<string, string> }): Promise<void>
  watch(): Promise<void>
  onDevice(listener: (found: Found) => void): Promise<void>
  onLost(listener: (lost: { service: string }) => void): Promise<void>
}

function androidTransport(): NearbyTransport {
  return {
    announce: (options) => DeviceNearby.announce(options),
    watch: () => DeviceNearby.watch(),
    onDevice: async (listener) => void (await DeviceNearby.addListener('device', listener)),
    onLost: async (listener) => void (await DeviceNearby.addListener('lost', listener)),
  }
}

function desktopTransport(bridge: DesktopBridge['nearby']): NearbyTransport {
  return {
    announce: (options) => bridge.announce(options),
    watch: () => bridge.watch(),
    onDevice: async (listener) => void bridge.onDevice(listener),
    onLost: async (listener) => void bridge.onLost(listener),
  }
}

/** This device's host role now: the tablet's host reports it, the desktop host's comes from the band's list. */
function ownRole(): 'host' | 'backup' | null {
  if (desktopNearby()) {
    if (!useDesktopHostStore.getState().running) return null
    const entry = useBandSettingsStore.getState().settings.hosts?.find((h) => h.hostId === getDeviceId())
    return entry?.priority === 1 ? 'host' : entry?.priority === 2 ? 'backup' : null
  }
  const host = useAndroidHostStore.getState()
  return !host.running ? null : host.active || host.priority === 1 ? 'host' : host.priority === 2 ? 'backup' : null
}

/** What this device says about itself. */
async function ownAnnouncement(): Promise<DeviceAnnouncement> {
  const { workspaces, activeWorkspaceId } = useWorkspaceStore.getState()
  const role = ownRole()
  // Offered as a possible host only while its owner lets it (#1132), with what the map needs to name it: port and certificate.
  const mayHost = useMayHostStore.getState().mayHost
  const identity = !mayHost ? null : desktopNearby() ? await desktopHostIdentity() : await androidHostIdentity()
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

/** Starts announcing and listening, once per app run (Android and desktop app; a browser tab relies on the host's list). */
export async function startDevicesNearby(): Promise<void> {
  const desktop = desktopNearby()
  if (started || (!isNativeApp() && !desktop)) return
  started = true
  const transport = desktop ? desktopTransport(desktop) : androidTransport()
  let last = ''
  const announce = async () => {
    const a = await ownAnnouncement()
    const txt = announcementTxt(a)
    const key = JSON.stringify(txt)
    if (key === last) return
    last = key
    await transport.announce({ name: `${a.name.replace(/\./g, ' ').slice(0, 40)} ${a.id.slice(0, 6)}`, txt }).catch(() => {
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
  useDesktopHostStore.subscribe(() => void announce())
  useBandSettingsStore.subscribe((state, previous) => state.settings.hosts !== previous.settings.hosts && void announce())

  await transport.onDevice((found) => {
    const announcement = announcementFromTxt(found.txt)
    if (!announcement) return
    useNearbyStore.setState((state) => {
      // One entry per device: a re-announcement under a new instance name replaces the old one.
      const heard = Object.fromEntries(Object.entries(state.heard).filter(([, h]) => h.announcement.id !== announcement.id))
      heard[found.service] = { announcement, address: found.address, service: found.service, heardAt: Date.now() }
      return { heard }
    })
  })
  await transport.onLost(({ service }) => {
    useNearbyStore.setState((state) => {
      const heard = { ...state.heard }
      delete heard[service]
      return { heard }
    })
  })
  await transport.watch()
    .then(() => useNearbyStore.setState({ listeningSince: Date.now() }))
    .catch(() => undefined)
}
