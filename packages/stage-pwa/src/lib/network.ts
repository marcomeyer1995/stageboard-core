import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

/** The network page's native side (#1133, docs/39 layer 1): `NetworkPlugin.java`. Android app only. */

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
  /** The band hotspot this app joined and stays on (#1087). */
  joined?: string | null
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

interface NetworkPlugin {
  status(): Promise<NetworkStatus>
  scan(): Promise<{ networks: NearbyNetwork[] }>
  openWifiPanel(): Promise<void>
  openLocationSettings(): Promise<void>
  startHotspot(): Promise<BandHotspot>
  stopHotspot(): Promise<void>
  join(options: { ssid: string; password: string }): Promise<void>
  leave(): Promise<void>
  addListener(event: 'hotspotStopped' | 'joinedLost', listener: () => void): Promise<PluginListenerHandle>
}

export const Network = registerPlugin<NetworkPlugin>('Network')

/** The text of a Wi-Fi QR code (the format phone cameras join from): `\`, `;`, `,`, `:` and `"` escaped. */
export function wifiQrText(hotspot: BandHotspot): string {
  const escape = (value: string) => value.replace(/([\\;,:"])/g, '\\$1')
  return `WIFI:T:WPA;S:${escape(hotspot.ssid)};P:${escape(hotspot.password)};;`
}
