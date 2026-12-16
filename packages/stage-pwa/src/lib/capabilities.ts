import {
  API_VERSION_MISMATCH_CODE,
  HEALTH_TIMEOUT_MS,
  type CapabilityId,
  type PluginHealth,
  type PluginInstallation,
} from 'shared-types'

/**
 * - `available`: a plugin provides it and is answering right now.
 * - `degraded`: the band installed it, but it is unreachable tonight - the widget stays
 *   in the layout and greys out (docs/07 Graceful Degradation).
 * - `missing`: no enabled plugin provides it at all - the widget is not offered.
 */
export type CapabilityStatus = 'available' | 'degraded' | 'missing'

/**
 * Why a capability has its status - a code, not free text, so the System status can say it in the
 * device's language (#1148). Each one maps to exactly one {@link HealthState}.
 * - `online`: the add-on answers.
 * - `no-heartbeat`: the Host never wrote a heartbeat for it (Host not reachable, add-on not running - unclear which).
 * - `heartbeat-stale`: the last heartbeat is older than HEALTH_TIMEOUT_MS (same: cause unclear).
 * - `reported-offline`: the add-on itself says its device is not there (a tablet's WebMIDI without a device).
 * - `reported-error`: the add-on itself reports a fault.
 * - `api-version`: the add-on was built for another add-on API version - a fault the add-on cannot fix itself.
 * - `device-not-found`: an add-on that runs on this device found nothing to talk to here (local probe).
 */
export type CapabilityReason =
  | 'online'
  | 'no-heartbeat'
  | 'heartbeat-stale'
  | 'reported-offline'
  | 'reported-error'
  | 'api-version'
  | 'device-not-found'

/**
 * What the System status shows (Marco, 2026-12-16): green online, grey "not connected" when the cause
 * is unclear or simply nothing is plugged in, red "Gestört" only when the add-on itself reports a fault.
 * Widgets don't see this split - for them both of the last two are `degraded`.
 */
export type HealthState = 'online' | 'not-connected' | 'error'

export function healthStateOf(reason: CapabilityReason): HealthState {
  switch (reason) {
    case 'online':
      return 'online'
    case 'reported-error':
    case 'api-version':
      return 'error'
    case 'no-heartbeat':
    case 'heartbeat-stale':
    case 'reported-offline':
    case 'device-not-found':
      return 'not-connected'
  }
}

export interface CapabilityDetail {
  status: CapabilityStatus
  reason: CapabilityReason
  /** The add-on the status comes from (its installation id and name). */
  pluginId: string
  pluginName: string
}

/**
 * Resolves what the UI may show, with the reason per capability. Server-side plugins are judged by
 * the heartbeat the Host writes; client-side ones (WebMIDI is a browser API) by a local probe,
 * because no server can know whether *this* tablet has a foot switch attached.
 */
export function resolveCapabilityDetails(
  installed: PluginInstallation[],
  health: PluginHealth,
  clientProbes: Record<CapabilityId, boolean>,
  now: number,
  /** The base capabilities an installed add-on implements (manifest `implements`, its `Addon` in the registry). */
  implementsOf: (pluginId: string) => readonly CapabilityId[] = () => [],
): Map<CapabilityId, CapabilityDetail> {
  const details = new Map<CapabilityId, CapabilityDetail>()
  const offer = (capability: CapabilityId, reason: CapabilityReason, plugin: PluginInstallation) => {
    const status: CapabilityStatus = reason === 'online' ? 'available' : 'degraded'
    // A capability several plugins provide is available as soon as one of them works.
    if (status === 'available' || !details.has(capability)) {
      details.set(capability, { status, reason, pluginId: plugin.id, pluginName: plugin.name })
    }
  }

  for (const plugin of installed) {
    if (!plugin.enabled) continue

    for (const capability of plugin.capabilities) {
      offer(capability, pluginReason(plugin, capability, health, clientProbes, now), plugin)
    }

    // A base capability (`mixer`) it implements: offered as soon as the add-on is - a desk's add-on runs on the device the desk is plugged into, and
    // whether it answers shows when a fader moves, as for every cue to it (no probe can tell from here).
    for (const base of implementsOf(plugin.id)) {
      offer(base, plugin.runtime === 'device' ? 'online' : pluginReason(plugin, base, health, clientProbes, now), plugin)
    }
  }

  return details
}

/** {@link resolveCapabilityDetails} without the reasons - what widgets and the layout need. */
export function resolveCapabilities(
  installed: PluginInstallation[],
  health: PluginHealth,
  clientProbes: Record<CapabilityId, boolean>,
  now: number,
  implementsOf: (pluginId: string) => readonly CapabilityId[] = () => [],
): Map<CapabilityId, CapabilityStatus> {
  return statusesOf(resolveCapabilityDetails(installed, health, clientProbes, now, implementsOf))
}

export function statusesOf(details: Map<CapabilityId, CapabilityDetail>): Map<CapabilityId, CapabilityStatus> {
  return new Map([...details].map(([capability, detail]) => [capability, detail.status]))
}

/** Why one plugin's capability is (not) available - the judgment both functions below share. */
export function pluginReason(
  plugin: PluginInstallation,
  capability: CapabilityId,
  health: PluginHealth,
  clientProbes: Record<CapabilityId, boolean>,
  now: number,
): CapabilityReason {
  if (plugin.runtime === 'device') {
    return clientProbes[capability] ? 'online' : 'device-not-found'
  }

  const entry = health.plugins[plugin.id]
  // Nobody writes "offline" when the Host dies, so a stale heartbeat - or none
  // at all - is the only signal the tablets get. It has to count as offline.
  // A stale entry says nothing about now - not even an error it once reported.
  if (!entry) return 'no-heartbeat'
  if (now - entry.lastSeenAt > HEALTH_TIMEOUT_MS) return 'heartbeat-stale'
  if (entry.status === 'error') return entry.message === API_VERSION_MISMATCH_CODE ? 'api-version' : 'reported-error'
  if (entry.status === 'offline') return 'reported-offline'
  return 'online'
}

/**
 * Same online/stale judgment `resolveCapabilities` uses per-plugin, exported for callers that
 * already know exactly which plugin instance they mean (DeviceStatusWidget: one specific
 * Logical Device's bound plugin, not "any plugin providing this capability").
 */
export function pluginStatus(
  plugin: PluginInstallation,
  capability: CapabilityId,
  health: PluginHealth,
  clientProbes: Record<CapabilityId, boolean>,
  now: number,
): CapabilityStatus {
  return pluginReason(plugin, capability, health, clientProbes, now) === 'online' ? 'available' : 'degraded'
}

/**
 * Which installed, enabled plugin to send a trigger for a given capability to - the
 * PluginRegistry on the Host keys plugins by this same id (see catalog.ts), so it
 * doubles as the `:name` path segment for `/plugins/:name/trigger`. Several plugins could
 * offer the same capability; the first enabled one wins, same tie-break as resolveCapabilities.
 */
export function pluginProviding(
  installed: PluginInstallation[],
  capability: CapabilityId,
): string | null {
  return installed.find((plugin) => plugin.enabled && plugin.capabilities.includes(capability))?.id ?? null
}

/** Status of a whole widget: the weakest of everything it requires. */
export function capabilityStatusFor(
  requires: CapabilityId[],
  statuses: Map<CapabilityId, CapabilityStatus>,
): CapabilityStatus {
  let worst: CapabilityStatus = 'available'
  for (const capability of requires) {
    const status = statuses.get(capability) ?? 'missing'
    if (status === 'missing') return 'missing'
    if (status === 'degraded') worst = 'degraded'
  }
  return worst
}
