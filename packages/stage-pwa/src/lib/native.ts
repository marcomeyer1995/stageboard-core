import i18n from '../i18n'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { getHostUrl } from './hostUrl'

/**
 * The native Android app (#348): the same web build inside a Capacitor shell. Only a few places
 * differ from the browser - mainly that the app's own origin (`https://localhost`) isn't the
 * Host, so the host address comes from pairing, and the host's self-signed
 * certificate is trusted by fingerprint instead of a "Trotzdem fortfahren" tap.
 */
export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

/**
 * What the desktop app (#780, packages/desktop) offers the page through its preload script: the same host pairing the Android shell does
 * (pin, pinned, fingerprintOf, discover), and the host it runs itself when "This computer is the host" is on.
 */
export interface DesktopBridge {
  hostTrust: Pick<HostTrustPlugin, 'pin' | 'pinned' | 'fingerprintOf'>
  discover(options: { timeoutMs: number }): Promise<{ servers: { name: string; address: string; port: number; fingerprint: string | null }[] }>
  /** This computer's own host - null while it is not the host. */
  ownHost(): Promise<{ host: string; fingerprint: string } | null>
  /** The host the app is paired with now: the desktop app takes its updates from there (/app/desktop). */
  hostChanged(url: string | null): Promise<void>
  /** The computer's own host, run when the band's role says so (#1132, host/desktopHost.ts) under the app's device id; onChange also
   * reports a host that stopped by itself. `identity`: its port and certificate, running or not, and the computer's LAN address. */
  thisHost: {
    status(): Promise<DesktopHostStatus>
    set(on: boolean, hostId?: string): Promise<DesktopHostStatus & { error: string | null }>
    identity(): Promise<{ port: number; fingerprint: string; address: string | null }>
    onChange(listener: (status: DesktopHostStatus) => void): () => void
  }
  /** The network page on the computer (docs/39 layer 1, desktop network.ts) - lib/network.ts maps it onto the Android plugin's calls. */
  network: {
    status(): Promise<import('./network').NetworkStatus>
    scan(): Promise<{ networks: import('./network').NearbyNetwork[] }>
    join(options: { ssid: string; password: string }): Promise<void>
    startHotspot(): Promise<import('./network').BandHotspot>
    stopHotspot(): Promise<void>
    openWifiPanel(): Promise<void>
  }
  /** The computer as a device nearby (docs/39, desktop nearby.ts) - the same calls as the Android plugin (lib/devicesNearby.ts). */
  nearby: {
    announce(own: { name: string; txt: Record<string, string> }): Promise<void>
    stopAnnouncing(): Promise<void>
    watch(): Promise<void>
    onDevice(listener: (found: { service: string; address: string | null; txt: Record<string, string> }) => void): () => void
    onLost(listener: (lost: { service: string }) => void): () => void
  }
}

/** The desktop app's own host as the page sees it: on or off, and the address the band's devices reach it at. */
export interface DesktopHostStatus {
  running: boolean
  url: string | null
}

/** The desktop app's own host, or null outside the desktop app. */
export function desktopHost(): DesktopBridge['thisHost'] | null {
  return desktopBridge()?.thisHost ?? null
}

/** The desktop app's network page, or null outside the desktop app. */
export function desktopNetwork(): DesktopBridge['network'] | null {
  return desktopBridge()?.network ?? null
}

/** The desktop app's devices nearby, or null outside the desktop app. */
export function desktopNearby(): DesktopBridge['nearby'] | null {
  return desktopBridge()?.nearby ?? null
}

function desktopBridge(): DesktopBridge | null {
  return typeof window !== 'undefined' ? ((window as unknown as { stageboardDesktop?: DesktopBridge }).stageboardDesktop ?? null) : null
}

/** The desktop app (#780): the same web build, loaded from https://localhost like the Android shell. */
export function isDesktopApp(): boolean {
  return desktopBridge() !== null
}

/** The app is bundled and its origin (https://localhost) is not a host: it pairs with one by certificate - Android and desktop alike. */
export function pairsWithHost(): boolean {
  return isNativeApp() || isDesktopApp()
}

/** The shell's certificate pinning (`HostTrustPlugin.java`): the WebView accepts a host's
 * certificate only if its SHA-256 fingerprint matches the one pinned for that host. */
interface HostTrustPlugin {
  pin(options: { host: string; fingerprint: string }): Promise<void>
  /** Reads the certificate the host presents (without trusting it) - for pairing by address. */
  fingerprintOf(options: { host: string }): Promise<{ fingerprint: string }>
  /** Downloads an update from the paired host (pinned certificate) and opens the installer. */
  downloadAndInstall(options: { url: string }): Promise<void>
  /** The fingerprint pinned for a host, or null. */
  pinned(options: { host: string }): Promise<{ fingerprint: string | null }>
}

// In the desktop app the same calls go to its preload bridge; Capacitor uses `web` there, as it is no native platform.
const HostTrust = registerPlugin<HostTrustPlugin>('HostTrust', {
  web: () => ({
    pin: (options: { host: string; fingerprint: string }) => desktopBridge()!.hostTrust.pin(options),
    pinned: (options: { host: string }) => desktopBridge()!.hostTrust.pinned(options),
    fingerprintOf: (options: { host: string }) => desktopBridge()!.hostTrust.fingerprintOf(options),
  }),
})

/** A Host found on the network (`ServerDiscoveryPlugin.java`, DNS-SD `_stageboard._tcp`, #351). */
export interface FoundHost {
  name: string
  /** `address` or `address:port` - the form the app stores and pins. */
  host: string
  /** From the host's announcement - only used to recognise the paired host, never to trust a new one. */
  fingerprint: string | null
}

const HostDiscovery = registerPlugin<Pick<DesktopBridge, 'discover'>>('HostDiscovery', { web: () => ({ discover: (options: { timeoutMs: number }) => desktopBridge()!.discover(options) }) })

/** Hosts announcing themselves on the local network. Empty in the browser. */
export async function discoverHosts(timeoutMs = 3000): Promise<FoundHost[]> {
  if (!pairsWithHost()) return []
  const { servers } = await HostDiscovery.discover({ timeoutMs })
  return servers
    .map((s) => ({ name: s.name, host: s.port === 443 ? s.address : `${s.address}:${s.port}`, fingerprint: s.fingerprint }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The paired host at a new address: the one announcing exactly the pinned fingerprint, on
 * another host. Never a host with a different certificate (#351). */
export function pickMovedHost(found: readonly FoundHost[], pinnedFingerprint: string, currentHost: string): FoundHost | null {
  return found.find((s) => s.fingerprint === pinnedFingerprint && s.host !== currentHost) ?? null
}

/**
 * Native app: if the paired Host doesn't answer at its stored address, look for it on the
 * network and switch to it silently when it is there under a new address with the same
 * certificate (#351) - e.g. another router at the venue gave it a new IP.
 */
export async function followHostIfMoved(): Promise<'reachable' | 'moved' | 'not-found' | 'skipped'> {
  const base = useHostUrlStore.getState().url
  if (!pairsWithHost() || !base) return 'skipped'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  try {
    if ((await fetch(`${base}/time`, { signal: controller.signal })).ok) return 'reachable'
  } catch {
    // Unreachable - look for it below.
  } finally {
    clearTimeout(timer)
  }
  const currentHost = new URL(base).host
  const { fingerprint } = await HostTrust.pinned({ host: currentHost })
  if (!fingerprint) return 'not-found'
  const moved = pickMovedHost(await discoverHosts(4000), fingerprint, currentHost)
  if (!moved) return 'not-found'
  await pairWithHost(moved.host, fingerprint)
  return 'moved'
}

/** Desktop app: while this computer is the host and the app is not paired with any host yet, it pairs with its own (#780). */
export async function pairWithOwnDesktopHost(): Promise<boolean> {
  const bridge = desktopBridge()
  if (!bridge || useHostUrlStore.getState().url) return false
  const own = await bridge.ownHost().catch(() => null)
  if (!own) return false
  await pairWithHost(own.host, own.fingerprint)
  return true
}

/**
 * Desktop app: once its own host runs, the app pairs with it unless it has a host already. A host stopped by the role keeps the pairing,
 * like the tablet's (#1132): a founder whose owner switched "may become host" off gets its host back by switching it on. Returns the
 * unsubscribe.
 */
export function followDesktopHost(): () => void {
  const thisHost = desktopHost()
  if (!thisHost) return () => undefined
  return thisHost.onChange((status) => {
    if (status.running) void pairWithOwnDesktopHost()
  })
}

/** Desktop app: tells the shell which host the app is paired with, now and whenever that changes - its updates come from there (#780).
 * Returns the unsubscribe. */
export function reportHostToDesktop(): () => void {
  const bridge = desktopBridge()
  if (!bridge) return () => undefined
  let last: string | null | undefined
  const report = () => {
    const url = useHostUrlStore.getState().url || null
    if (url === last) return
    last = url
    void bridge.hostChanged(url).catch(() => undefined)
  }
  report()
  return useHostUrlStore.subscribe(report)
}

/** The address the app stores and pins for a host URL: the host, with the port only when it is not 443. */
export function hostOfUrl(url: string): string {
  const parsed = new URL(url)
  return parsed.port && parsed.port !== '443' ? `${parsed.hostname}:${parsed.port}` : parsed.hostname
}

/**
 * Which of the band's listed hosts the app should pin (host backup, #916): those with a fingerprint that
 * are not pinned yet. The admin entered the fingerprint once on the stage map, and a fingerprint from the
 * band settings counts as trusted (Marco, 2026-11-17) - so every device can move to the backup without
 * having confirmed its certificate itself. A host already pinned to a *different* fingerprint is never
 * overwritten: a changed certificate is a conflict to report, not something to trust silently.
 */
export function hostsToPin(
  hosts: readonly { url: string; certFingerprint?: string }[],
  pinned: Readonly<Record<string, string | null>>,
): { pin: { host: string; fingerprint: string }[]; conflicts: string[] } {
  const pin: { host: string; fingerprint: string }[] = []
  const conflicts: string[] = []
  for (const entry of hosts) {
    if (!entry.certFingerprint) continue
    const host = hostOfUrl(entry.url)
    const have = pinned[host] ?? null
    if (have === null) pin.push({ host, fingerprint: entry.certFingerprint })
    else if (have !== entry.certFingerprint) conflicts.push(host)
  }
  return { pin, conflicts }
}

/** Pins the listed hosts the shell does not know yet. Never throws: without a shell nothing is pinned. */
export async function pinListedHosts(hosts: readonly { url: string; certFingerprint?: string }[]): Promise<{ pin: { host: string; fingerprint: string }[]; conflicts: string[] }> {
  try {
    const pinned: Record<string, string | null> = {}
    for (const entry of hosts) {
      const host = hostOfUrl(entry.url)
      pinned[host] = (await HostTrust.pinned({ host })).fingerprint
    }
    const result = hostsToPin(hosts, pinned)
    for (const { host, fingerprint } of result.pin) await HostTrust.pin({ host, fingerprint })
    return result
  } catch {
    return { pin: [], conflicts: [] }
  }
}

/** "aa bb cc …": the first bytes of a fingerprint, readable enough to compare by eye. */
export function shortFingerprint(fingerprint: string): string {
  return (fingerprint.match(/../g) ?? []).slice(0, 8).join(' ').toUpperCase()
}

/** Pairs this app with a Host: pins its certificate and makes it the host address. */
export async function pairWithHost(host: string, fingerprint: string): Promise<void> {
  await HostTrust.pin({ host, fingerprint: fingerprint.toLowerCase() })
  useHostUrlStore.getState().setUrl(`https://${host}`)
}

/** The certificate fingerprint a host presents, for pairing by a typed-in address. */
export async function hostFingerprint(host: string): Promise<string> {
  return (await HostTrust.fingerprintOf({ host })).fingerprint
}

/**
 * Makes sure the native app trusts the certificate a host presents before a call to it - the shell refuses every host it has not pinned (an untrusted
 * certificate shows only as a failed request). A host whose pinned certificate is the one it presents is not asked about again; a new one, or one that
 * presents another certificate than the pinned, is put to the person (`confirm` gets the question) and pinned when they agree. In a browser there is
 * nothing to pin. The address may carry a scheme and a path.
 */
export async function trustHostFor(address: string, confirm: (question: { title: string; message: string }) => Promise<boolean>): Promise<'trusted' | 'declined' | 'unreachable'> {
  if (!pairsWithHost()) return 'trusted'
  const host = address.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  let fingerprint: string
  try {
    fingerprint = (await hostFingerprint(host)).toLowerCase()
  } catch {
    return 'unreachable'
  }
  const pinned = (await HostTrust.pinned({ host }).catch(() => ({ fingerprint: null }))).fingerprint
  if (pinned && pinned.toLowerCase() === fingerprint) return 'trusted'
  if (!(await confirm(pairingConfirmation(host, host, fingerprint)))) return 'declined'
  await HostTrust.pin({ host, fingerprint })
  return 'trusted'
}

/** This app build's number (scripts/build-android-app.sh) - 0 for a dev/debug build. */
export const APP_VERSION_CODE = Number(import.meta.env.VITE_APP_VERSION_CODE ?? 0)

export interface AppUpdate {
  versionCode: number
  versionName: string
}

/** The host the offered build came from, so the APK is downloaded from the same one. */
let offeredBy: string | null = null

/**
 * The host that hands out the app (#962): the paired host when it can, else another host the band lists. A tablet host hands out the
 * release app it runs (#1052); one running a dev build says so (501 `app-distribution`), and the device asks the band's laptop host.
 * Loaded when needed: choosing a host reads the band's settings, which pull in the database.
 */
async function appHost(): Promise<string | null> {
  if (!getHostUrl()) return null
  const { resolveHostFor } = await import('./jobHost')
  const resolved = await resolveHostFor('GET', '/app/version.json')
  return resolved.base
}

/** The app build a host of the band offers - null without a host, when none hands out an app
 * build, or when it can't be reached. */
export async function fetchOfferedAppVersion(): Promise<AppUpdate | null> {
  const base = await appHost().catch(() => null)
  if (!base) return null
  try {
    const response = await fetch(`${base}/app/version.json`)
    if (!response.ok) return null
    offeredBy = base
    return (await response.json()) as AppUpdate
  } catch {
    return null
  }
}

/** The host's app build if it is newer than this one. Null in the browser, for dev builds, and
 * whenever `fetchOfferedAppVersion` has nothing. */
export async function checkForAppUpdate(): Promise<AppUpdate | null> {
  if (!isNativeApp() || APP_VERSION_CODE === 0) return null
  const offered = await fetchOfferedAppVersion()
  return offered && offered.versionCode > APP_VERSION_CODE ? offered : null
}

/** Downloads the offered app build (from the host that offered it) and opens Android's installer. */
export async function installAppUpdate(): Promise<void> {
  const base = offeredBy ?? (await appHost().catch(() => null))
  if (!base) throw new Error('Kein Host verbunden')
  await HostTrust.downloadAndInstall({ url: `${base}/app/stageboard.apk` })
}

/** The native side's own reason for a failed update (e.g. "certificate is not the paired one"),
 * shown with the message - without it a failure on one phone could not be told apart (2026-10-20). */
export function updateFailureReason(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^Update failed: /, '') || i18n.t('system:unknownError')
}

/** The question asked before trusting a Host's certificate (#377): name, address and the
 * fingerprint each on their own line instead of one long sentence. */
export function pairingConfirmation(name: string, host: string, fingerprint: string): { title: string; message: string } {
  const where = name && name !== host ? `${name}\n${host}` : host
  return {
    title: i18n.t('band:pairing.title'),
    message: i18n.t('band:pairing.message', { where, fingerprint: shortFingerprint(fingerprint) }),
  }
}

interface SaveFilePlugin {
  begin(options: { name: string; mimeType: string }): Promise<void>
  /** `data`: base64. */
  append(options: { data: string }): Promise<void>
  cancel(): Promise<void>
  finish(options?: { folder?: string; pruneSuffix?: string; keep?: number }): Promise<{ saved: boolean }>
  pickFolder(): Promise<{ uri?: string; name?: string }>
  checkFolder(options: { folder: string }): Promise<{ ok: boolean }>
}
const NativeSaveFile = registerPlugin<SaveFilePlugin>('SaveFile')
/** Bytes per bridge message: a band with its tracks is hundreds of MB, one message that size runs the app out of memory (2026-12-03). */
export const SAVE_CHUNK_BYTES = 512 * 1024

/** Bytes as base64, in steps that never hand a huge argument list to `String.fromCharCode`. */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

/** Hands the file's bytes over as they come; resolves once they are taken (the next one may follow). */
export type FileSink = (chunk: Uint8Array) => Promise<void>

/**
 * Saves a file the person keeps (#1097), written piece by piece by `write`: in the browser and the
 * desktop app a download; in the Android app - whose WebView ignores download links - Android's
 * "Save as" via `SaveFilePlugin.java`, which only opens once `write` has finished, so a file that
 * failed half way never asks where to go. False when the person cancelled the dialog; a failing
 * `write` throws and nothing is saved.
 */
export async function saveFile(
  name: string,
  mimeType: string,
  write: (sink: FileSink) => Promise<void>,
  /** Into a folder chosen once (`pickBackupFolder`), without a dialog - the automatic backup (#363); there only the newest `keep`
   * files ending in `pruneSuffix` stay. Android app only. */
  into?: { folder: string; pruneSuffix?: string; keep?: number },
): Promise<boolean> {
  if (into && !isNativeApp()) throw new Error('Saving into a folder needs the Android app')
  if (isNativeApp()) {
    await NativeSaveFile.begin({ name, mimeType })
    try {
      await write(async (chunk) => {
        for (let at = 0; at < chunk.length; at += SAVE_CHUNK_BYTES) await NativeSaveFile.append({ data: toBase64(chunk.subarray(at, at + SAVE_CHUNK_BYTES)) })
      })
    } catch (error) {
      await NativeSaveFile.cancel().catch(() => undefined)
      throw error
    }
    return (await NativeSaveFile.finish(into)).saved
  }
  const parts: Uint8Array[] = []
  await write(async (chunk) => void parts.push(chunk.slice()))
  const url = URL.createObjectURL(new Blob(parts, { type: mimeType }))
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = name
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
  return true
}

/** Lets the person choose a folder the app may write backups into from then on (Android keeps the permission); null when cancelled. */
export async function pickBackupFolder(): Promise<{ uri: string; name: string } | null> {
  if (!isNativeApp()) return null
  const picked = await NativeSaveFile.pickFolder()
  return picked.uri ? { uri: picked.uri, name: picked.name ?? picked.uri } : null
}

/** The chosen backup folder is there and writable (a pulled USB stick, a revoked permission: no). */
export async function backupFolderReady(folder: string): Promise<boolean> {
  if (!isNativeApp()) return false
  return (await NativeSaveFile.checkFolder({ folder }).catch(() => ({ ok: false }))).ok
}

const NativePrint = registerPlugin<{ print(options: { name: string }): Promise<void> }>('Print')

/** Prints the page (its print styles decide what is on paper): the browser's own dialog, in the
 * app Android's print dialog via `PrintPlugin.java` - the WebView ignores window.print(). */
export async function printPage(name: string): Promise<void> {
  if (isNativeApp()) await NativePrint.print({ name })
  else window.print()
}
