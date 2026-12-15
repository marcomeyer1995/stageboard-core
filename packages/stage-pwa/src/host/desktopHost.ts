import { create } from 'zustand'
import type { HostCandidate } from '../lib/devicesNearbyList'
import { getDeviceId } from '../lib/deviceId'
import { desktopHost, isDesktopApp, pairWithOwnDesktopHost, type DesktopHostStatus } from '../lib/native'
import { useMayHostStore } from '../store/useMayHostStore'
import { followRole } from './followRole'

/**
 * The desktop app's own host (#780) as the page sees it: node-host in the app's utility process. Since #1132 the page starts and stops it
 * from the band's role like the tablet's (`followRole.ts`) - no Start/Stop, only "may become host". It runs under the app's device id, so
 * the computer is one device on the stage map (docs/39).
 */
export const useDesktopHostStore = create<DesktopHostStatus & { error: string | null }>(() => ({ running: false, url: null, error: null }))

/** Switches in flight: the host's own report meanwhile is left to the switch's answer. */
let switching = 0

/**
 * Starts or stops the desktop host; resolves once it runs (or failed, with the reason in the store). A host that starts while the app is
 * paired with nothing - founding a band - is paired with first, and only then shown as running: the role rule must see it hosting its
 * own band, or it would stop it again at once.
 */
export async function setDesktopHost(on: boolean): Promise<void> {
  const thisHost = desktopHost()
  if (!thisHost) return
  switching++
  try {
    const status = await thisHost.set(on, getDeviceId())
    if (status.running) await pairWithOwnDesktopHost().catch(() => false)
    useDesktopHostStore.setState({ running: status.running, url: status.url, error: status.error })
  } finally {
    switching--
  }
}

/** Where the desktop host listens and which certificate it shows, running or not (null outside the desktop app). */
let identity: { port: number; fingerprint: string } | null = null
export async function desktopHostIdentity(): Promise<{ port: number; fingerprint: string; address: string | null } | null> {
  const thisHost = desktopHost()
  if (!thisHost) return null
  try {
    const own = await thisHost.identity()
    identity = { port: own.port, fingerprint: own.fingerprint.toLowerCase() }
    return { ...identity, address: own.address }
  } catch {
    return identity ? { ...identity, address: null } : null
  }
}

/** The computer as a possible host for the stage map (#1132): only while its owner lets it, and only with an address the band can reach. */
export async function desktopHostCandidate(): Promise<HostCandidate | null> {
  if (!useMayHostStore.getState().mayHost) return null
  const own = await desktopHostIdentity()
  if (!own?.address) return null
  return { hostId: getDeviceId(), url: `https://${own.address}${own.port === 443 ? '' : `:${own.port}`}`, certFingerprint: own.fingerprint }
}

let following = false

/** The desktop host follows the band's role (#1132). Called once at app start; a host that stopped by itself starts again. */
export function followDesktopHostRole(): void {
  const thisHost = desktopHost()
  if (following || !isDesktopApp() || !thisHost) return
  following = true
  let watcher: () => void = () => undefined
  thisHost.onChange((status) => {
    if (switching > 0) return
    useDesktopHostStore.setState({ running: status.running, url: status.url })
    watcher()
  })
  void thisHost
    .status()
    .then(async (status) => {
      useDesktopHostStore.setState({ running: status.running, url: status.url })
      // Already running at start and the app paired with nothing: it pairs with it first, so the rule sees it hosting its own band.
      if (status.running) await pairWithOwnDesktopHost()
    })
    .catch(() => undefined)
    .finally(() =>
      followRole({
        running: () => useDesktopHostStore.getState().running,
        start: () => setDesktopHost(true),
        stop: () => setDesktopHost(false),
        watch: (apply) => {
          watcher = apply
        },
      }),
    )
}
