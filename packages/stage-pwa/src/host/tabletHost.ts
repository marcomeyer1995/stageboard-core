import { createHostLeaseService, type HostLeaseService, type LeaseStatus } from 'sync-host'

/**
 * The tablet's view of the shared host service (host backup, #947, #949): the lease, takeover, handback and
 * invitation logic is `sync-host`'s `createHostLeaseService` - the very code the laptop's Host runs.
 * What is the tablet's own is small: it is the host of a band its list names it for, or of a band it founded itself
 * while no other host is listed - like the laptop, which is the host of the band it holds while nobody else is
 * listed. A tablet that merely joined a band never makes itself its host. The native host answers the clock with
 * the primary's offset only once it is the host.
 */
export interface TabletHostState {
  hostId: string
  epoch: number
  /** This tablet is the band's host right now and serves it. */
  active: boolean
  /** A primary that has seen a higher epoch than its own: it stays quiet and copies the backup's data. */
  outdated: boolean
  /** What the band's list says this tablet is, or null while it is not listed (or listed alone). */
  priority: 1 | 2 | null
}

export interface TabletHost {
  /** The shared service, for what needs more than the view below (admin takeover, origins, ...). */
  service: HostLeaseService
  state(): TabletHostState
  lease(): LeaseStatus | null
  /** Offset to add to the native clock answer: the primary's, once this tablet has taken over; else none. */
  clockOffsetMs(): number
  /** Band time as the shared service serves it. */
  bandTime(): number
}

export type TabletHostDeps = Parameters<typeof createHostLeaseService>[0] & {
  /** This tablet founded the band it holds, and the band's list names no other host. */
  ownsUnlistedBand: () => boolean
}

export function createTabletHost(deps: TabletHostDeps): TabletHost {
  const service = createHostLeaseService(deps)
  return {
    service,
    state() {
      const priority = service.priority()
      return {
        hostId: deps.selfHostId,
        epoch: service.epoch(),
        active: service.isBandHost() && (priority !== null || deps.ownsUnlistedBand()),
        outdated: service.outdated(),
        priority,
      }
    },
    lease: () => service.status(),
    clockOffsetMs: () => (service.isActive() ? (service.clockOffsetMs() ?? 0) : 0),
    bandTime: () => service.bandTime(),
  }
}
