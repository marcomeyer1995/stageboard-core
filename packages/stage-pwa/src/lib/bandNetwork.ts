import type { BandNetwork } from 'shared-types'
import type { NetworkStatus } from './network'

/**
 * Where this device stands towards the band network (#1183), in the words "Host & devices" uses:
 * - `none`: the band has not chosen one yet;
 * - `unknown`: this device cannot tell which Wi-Fi it is in (a browser);
 * - `makesIt`: this device's own hotspot is the band network;
 * - `outside`: this device is in another network - the band's devices and the host are not reachable from here;
 * - `inHostOk` / `inHostMissing`: this device is in the band network, and the host answers / does not.
 */
export type BandNetworkState = 'none' | 'unknown' | 'makesIt' | 'outside' | 'inHostOk' | 'inHostMissing'

export function bandNetworkState(
  network: BandNetwork | undefined,
  status: NetworkStatus | null,
  host: { reachable: boolean | null; isThisDevice: boolean },
): BandNetworkState {
  if (!network) return 'none'
  if (!status) return 'unknown'
  if (status.hotspot?.ssid === network.ssid) return 'makesIt'
  // On Android the app may be bound to the band hotspot while the system's Wi-Fi is another one (#1087).
  const inIt = status.ssid === network.ssid || status.joined === network.ssid || (status.staySsid === network.ssid && status.stayBound === true)
  if (!inIt) return 'outside'
  return host.isThisDevice || host.reachable === true ? 'inHostOk' : 'inHostMissing'
}

/** What the admin's form starts with: the band network as it is, else this device's open hotspot, else the Wi-Fi it is in. */
export function bandNetworkDraft(network: BandNetwork | undefined, status: NetworkStatus | null): BandNetwork {
  if (network) return network
  if (status?.hotspot) return { ssid: status.hotspot.ssid, password: status.hotspot.password, kind: 'hotspot' }
  return { ssid: status?.ssid ?? '', password: '', kind: 'router' }
}
