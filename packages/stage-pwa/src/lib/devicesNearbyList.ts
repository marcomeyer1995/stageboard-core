import type { BandHostEntry, DeviceAnnouncement, DeviceInfoEntry } from 'shared-types'

/** The list of devices nearby (#1131, docs/39 layer 2) - pure, from what this device hears and what the host knows. The runtime is
 * `devicesNearby.ts`. */

export interface HeardDevice {
  announcement: DeviceAnnouncement
  address: string | null
  /** The DNS-SD instance name - what a "lost" event names. */
  service: string
  heardAt: number
}

export interface NearbyDevice {
  id: string
  name: string
  /** Holds the open band (by its tag), or is one of its registered devices. */
  inBand: boolean
  /** Heard on the network right now. */
  heard: boolean
  /** Signed in with the band's host right now (device info) - known even where announcements are blocked. */
  signedIn: boolean
  capabilities: readonly string[]
  /** Its host role, only when it plays it for the open band. */
  role: 'host' | 'backup' | null
  address: string | null
}

/** A device-info report older than this no longer counts as signed in (as the map's own check reads it). */
const SIGNED_IN_MS = 30_000

/**
 * One list from both sources, the own device left out, sorted: the band's devices first, then by name. Pure - the store and the map
 * call it with what they have.
 */
export function nearbyDevices(input: {
  heard: readonly HeardDevice[]
  ownId: string
  bandTag: string | null
  /** The band's registered devices, id -> name. */
  bandDevices: ReadonlyMap<string, string>
  signedIn: Readonly<Record<string, Pick<DeviceInfoEntry, 'lastSeenAt'>>>
  now: number
}): NearbyDevice[] {
  const byId = new Map<string, NearbyDevice>()
  for (const { announcement: a, address } of input.heard) {
    if (a.id === input.ownId) continue
    const inBand = (input.bandTag !== null && a.bands.includes(input.bandTag)) || input.bandDevices.has(a.id)
    byId.set(a.id, {
      id: a.id,
      name: input.bandDevices.get(a.id) ?? a.name,
      inBand,
      heard: true,
      signedIn: false,
      capabilities: a.capabilities,
      role: input.bandTag !== null && a.roleBand === input.bandTag ? a.role : null,
      address,
    })
  }
  for (const [id, entry] of Object.entries(input.signedIn)) {
    if (id === input.ownId || input.now - entry.lastSeenAt > SIGNED_IN_MS) continue
    const known = byId.get(id)
    if (known) known.signedIn = true
    else byId.set(id, { id, name: input.bandDevices.get(id) ?? id, inBand: true, heard: false, signedIn: true, capabilities: [], role: null, address: null })
  }
  return [...byId.values()].sort((a, b) => Number(b.inBand) - Number(a.inBand) || a.name.localeCompare(b.name))
}

/**
 * Evidence that the network keeps devices apart (docs/39 §5.4): a band device signed in with the host from a native app - which would
 * announce itself - stays unheard while this device has been listening for a while. A device alone never gets a hint.
 */
export function blockedDevices(input: {
  listeningSince: number | null
  now: number
  nearby: readonly NearbyDevice[]
  native: ReadonlySet<string>
}): NearbyDevice[] {
  if (input.listeningSince === null || input.now - input.listeningSince < 15_000) return []
  return input.nearby.filter((d) => d.signedIn && !d.heard && input.native.has(d.id))
}

/** What the band's host list needs to name a device host (#1132) - who it is, where its host listens, its certificate. */
export type HostCandidate = Pick<BandHostEntry, 'hostId' | 'url' | 'certFingerprint'>

/** A heard device as a possible host: only when it offers itself (capability `host`, its owner lets it) and says where and with which
 * certificate. Null otherwise - the map does not offer it. */
export function hostCandidateOf(heard: Pick<HeardDevice, 'announcement' | 'address'>): HostCandidate | null {
  const { announcement: a, address } = heard
  if (!a.capabilities.includes('host') || !address || a.hostPort === null || a.fingerprint === null) return null
  return { hostId: a.id, url: `https://${address.includes(':') ? `[${address}]` : address}:${a.hostPort}`, certFingerprint: a.fingerprint }
}
