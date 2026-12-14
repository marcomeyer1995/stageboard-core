import type { BandHostEntry } from 'shared-types'

/**
 * When a device runs its host (#1132, docs/39 layer 3) - one rule instead of a "Start host" switch:
 * - the band's host list on the stage map names it (host or backup), or it is the host the app is paired with itself (it founded the
 *   band and hosts it, 2026-12-07);
 * - and its owner has not switched "This device may become host" off.
 * `start`/`stop` only when that differs from what runs now.
 */
export function hostRoleAction(input: {
  deviceId: string
  hosts: readonly BandHostEntry[] | undefined
  mayHost: boolean
  /** The app's paired host is this device's own (loopback). */
  pairedToSelf: boolean
  running: boolean
}): 'start' | 'stop' | 'keep' {
  const listed = (input.hosts ?? []).some((h) => h.hostId === input.deviceId)
  const wanted = input.mayHost && (listed || input.pairedToSelf)
  if (wanted && !input.running) return 'start'
  if (!wanted && input.running) return 'stop'
  return 'keep'
}
