import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { desktopNetwork } from './native'

/** The network page's native side (#1133, docs/39 layer 1): `NetworkPlugin.java` on Android, the desktop app's main process
 * (packages/desktop `network.ts`) on a computer - the same calls. */

export interface NetworkStatus {
  transport: 'wifi' | 'ethernet' | 'cellular' | 'other' | 'none'
  internet: boolean
  /** The Wi-Fi's name - null without the permission (Android hides it) or when not on Wi-Fi. */
  ssid?: string | null
  /** 0-4. */
  signal?: number | null
  wifiOn: boolean
  permitted: boolean
  /** Location switched on - without it Android names no network and lists none. */
  locationOn: boolean
  /** Joining a band hotspot from the app (Android 10+). */
  canJoin: boolean
  /** This device's band hotspot, while it is open. */
  hotspot?: BandHotspot
  /** What the hotspot's own mDNS responder does ("on ap0 10.x.x.x", "off", why it failed) - for diagnosis. */
  hotspotMdns?: string
  /** The band hotspot this app joined and stays on (#1087), while bound to it. */
  joined?: string | null
  /** What the app stays on (#1087) while that request runs - also while the network is gone. Android only. */
  staying?: 'wifi' | 'ethernet' | null
  /** The hotspot's name while staying on one. */
  staySsid?: string | null
  /** The app's traffic runs over that network now. */
  stayBound?: boolean
  /** A cable network is there (Android) - the app can stay on it. */
  ethernetAvailable?: boolean
  /** False where there is no Wi-Fi to list networks with (a computer without one). */
  canScan?: boolean
  /** Tapping a network in the list joins it (the desktop app); on Android the system's Wi-Fi panel does. */
  joinFromList?: boolean
  /** The band hotspot: 'fixed' - the same name and password every time (the computer's hotspot; on Android a Wi-Fi Direct group,
   * #1183); 'none' - this device cannot open one. */
  hotspotSupport?: 'fixed' | 'none'
}

export interface BandHotspot {
  ssid: string
  password: string
}

export interface NearbyNetwork {
  ssid: string
  signal: number
  secure: boolean
}

export interface NetworkPlugin {
  status(): Promise<NetworkStatus>
  scan(): Promise<{ networks: NearbyNetwork[] }>
  openWifiPanel(): Promise<void>
  openLocationSettings(): Promise<void>
  startHotspot(): Promise<BandHotspot>
  stopHotspot(): Promise<void>
  join(options: { ssid: string; password: string }): Promise<void>
  joinEthernet(): Promise<void>
  leave(): Promise<void>
  addListener(event: 'hotspotStopped' | 'joinedLost' | 'joinedBack', listener: () => void): Promise<PluginListenerHandle>
}

const noListener: PluginListenerHandle = { remove: async () => undefined }

// In the desktop app the calls go to its preload bridge; Capacitor uses `web` there, as it is no native platform.
export const Network = registerPlugin<NetworkPlugin>('Network', {
  web: () => {
    const desktop = desktopNetwork()
    if (!desktop) return {}
    return {
      status: () => desktop.status(),
      scan: () => desktop.scan(),
      openWifiPanel: () => desktop.openWifiPanel(),
      openLocationSettings: async () => undefined,
      startHotspot: () => desktop.startHotspot(),
      stopHotspot: () => desktop.stopHotspot(),
      join: (options: { ssid: string; password: string }) => desktop.join(options),
      joinEthernet: async () => undefined,
      leave: async () => undefined,
      addListener: async () => noListener,
    }
  },
})

/** The text of a Wi-Fi QR code (the format phone cameras join from): `\`, `;`, `,`, `:` and `"` escaped. */
export function wifiQrText(hotspot: BandHotspot): string {
  const escape = (value: string) => value.replace(/([\\;,:"])/g, '\\$1')
  return `WIFI:T:WPA;S:${escape(hotspot.ssid)};P:${escape(hotspot.password)};;`
}

/**
 * Reads a Wi-Fi QR code (`WIFI:T:WPA;S:name;P:password;;`, the band hotspot's code from {@link wifiQrText}, and the format phones
 * show for their own hotspots) - null for anything else. Fields in any order, `\` escapes undone.
 */
export function parseWifiQr(text: string): BandHotspot | null {
  if (!text.startsWith('WIFI:')) return null
  const fields: Record<string, string> = {}
  for (const [, key, value] of text.slice(5).matchAll(/([A-Z]+):((?:\\.|[^;])*);/g)) fields[key!] = value!.replace(/\\(.)/g, '$1')
  if (!fields.S) return null
  return { ssid: fields.S, password: fields.P ?? '' }
}

