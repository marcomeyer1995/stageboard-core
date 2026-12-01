import type { AudioOutputHealth, DeviceInfoEntry } from 'shared-types'

/** A reserve below this (ms) is about to drop out - shown red before it does. */
export const TIGHT_LEAD_MS = 30

/** The light of a device card: ok (green), warn, danger, or off (grey - nothing wrong to say, it is just not there). */
export type DeviceTone = 'ok' | 'warn' | 'danger' | 'off'

/** What a device card says at a glance (#869): one light and one short status, the worst of app, network, sound and sync. */
export interface DeviceStatus {
  tone: DeviceTone
  /** An i18n key of `devices:status.*`. */
  key: 'blocked' | 'noData' | 'unreachable' | 'appClosed' | 'background' | 'sound' | 'vitals' | 'syncError' | 'offline' | 'syncing' | 'fine'
}

/** Whether the native audio output played cleanly over the last minute (docs/30); the WebView path counts as fine unless it fell back. */
export function audioOk(health: AudioOutputHealth): boolean {
  if (health.path === 'webview') return !health.fellBack
  const tight = health.leadMinMs !== null && health.leadMinMs < TIGHT_LEAD_MS
  return health.missingMs === 0 && health.jumps === 0 && !tight && !health.estimated
}

/**
 * The status of one device card. A page that is hidden - screen locked, app in the background - reports long frames and
 * stalls that say nothing about the app (#869: the Fire, locked and playing cleanly, read "App hängt"), so its condition is not
 * judged then: it reads "screen locked or in the background".
 */
export function deviceStatus(input: { revoked: boolean; info: DeviceInfoEntry | undefined; appOpen: boolean }): DeviceStatus {
  const { revoked, info, appOpen } = input
  if (revoked) return { tone: 'danger', key: 'blocked' }
  if (!info) return { tone: 'off', key: 'noData' }
  if (!appOpen) return info.networkReachable === false ? { tone: 'off', key: 'unreachable' } : { tone: 'off', key: 'appClosed' }
  if (info.audioOutput && !audioOk(info.audioOutput)) return { tone: 'danger', key: 'sound' }
  if (info.foreground === false) return { tone: 'ok', key: 'background' }
  if (info.vitals && info.vitals.level !== 'ok') return { tone: info.vitals.level === 'error' ? 'danger' : 'warn', key: 'vitals' }
  if (info.syncStatus === 'error') return { tone: 'danger', key: 'syncError' }
  if (info.syncStatus === 'offline') return { tone: 'warn', key: 'offline' }
  if (info.syncStatus === 'syncing') return { tone: 'ok', key: 'syncing' }
  return { tone: 'ok', key: 'fine' }
}

/**
 * The host name worth showing beside an IP, or null: a reverse-DNS name that only spells the address (a Fritz!Box answers
 * `192-168-178-179-fritz-box-fritz-box-….fritz.box`) says nothing the IP does not.
 */
export function shownHostname(ip: string, hostname: string | null | undefined): string | null {
  if (!hostname) return null
  return hostname.startsWith(ip.replace(/\./g, '-')) || hostname.startsWith(ip) ? null : hostname
}
