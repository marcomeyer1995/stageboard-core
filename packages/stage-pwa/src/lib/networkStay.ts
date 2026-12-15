import { create } from 'zustand'
import { Network } from './network'
import { isNativeApp } from './native'

/**
 * The network this device stays on (#1087): a band hotspot by name, or the cable. Chosen on the network page; the Android side keeps
 * the choice and takes the network again when the app starts and whenever it comes back, so Android wandering off to the home Wi-Fi
 * does not take the app with it. Here only what that side reports: what is chosen and whether the app runs over it right now - the
 * status bar says "bandNetworkGone" while it does not. Android only: the desktop app joins with the system and has no such binding.
 */
export type StayChoice = { kind: 'wifi'; ssid: string } | { kind: 'ethernet' }

interface NetworkStayState {
  choice: StayChoice | null
  /** The app's traffic runs over the chosen network now; null while not known yet. */
  bound: boolean | null
}

export const useNetworkStayStore = create<NetworkStayState>(() => ({ choice: null, bound: null }))

/** Reads the native side's state into the store. */
export async function refreshNetworkStay(): Promise<void> {
  const status = await Network.status()
  const choice: StayChoice | null =
    status.staying === 'ethernet' ? { kind: 'ethernet' } : status.staying === 'wifi' && status.staySsid ? { kind: 'wifi', ssid: status.staySsid } : null
  useNetworkStayStore.setState({ choice, bound: choice ? (status.stayBound ?? null) : null })
}

/** Joins the band hotspot and stays on it, also after a restart. */
export async function stayOnWifi(ssid: string, password: string): Promise<void> {
  try {
    await Network.join({ ssid, password })
  } finally {
    await refreshNetworkStay()
  }
}

/** Stays on the cable, also after a restart. */
export async function stayOnEthernet(): Promise<void> {
  try {
    await Network.joinEthernet()
  } finally {
    await refreshNetworkStay()
  }
}

/** Back to whatever network Android picks; forgets the choice. */
export async function leaveStay(): Promise<void> {
  await Network.leave()
  await refreshNetworkStay()
}

let following = false

/** At start (Android app): the store follows the native side - gone, back. */
export function followNetworkStay(): void {
  if (following || !isNativeApp()) return
  following = true
  void Network.addListener('joinedLost', () => useNetworkStayStore.setState({ bound: false }))
  void Network.addListener('joinedBack', () => useNetworkStayStore.setState({ bound: true }))
  void refreshNetworkStay().catch(() => undefined)
}
