/**
 * Versions between host and players (docs/33 §5, #889). Native apps bring their own UI, so a band's host and its devices can run different
 * builds - a band never updates all at once, and an offline band cannot. What they must agree on is the **protocol**: the documents, live
 * channels and endpoints they share.
 *
 * `PROTOCOL_VERSION` rises with a change an older player cannot follow. Every change keeps the previous player working for a while
 * (documents only get optional fields); when that ends, `MIN_PLAYER_PROTOCOL` rises too. Same pattern as an add-on's `apiVersion` (docs/32 §12).
 */
export const PROTOCOL_VERSION = 1
/** The oldest player protocol a host of this build still serves. */
export const MIN_PLAYER_PROTOCOL = 1

/** `ok`: they fit. `playerTooOld`: this app must be updated to use the host. `hostOlder`: works; what the host does not have yet stays off. */
export type VersionFit = 'ok' | 'playerTooOld' | 'hostOlder'

/** How this player fits a host's announcement (`/time`); a host that says nothing is taken as protocol 1. */
export function versionFit(player: number, host: { protocol?: number | undefined; minPlayerProtocol?: number | undefined }): VersionFit {
  if (player < (host.minPlayerProtocol ?? 1)) return 'playerTooOld'
  if ((host.protocol ?? 1) < player) return 'hostOlder'
  return 'ok'
}
