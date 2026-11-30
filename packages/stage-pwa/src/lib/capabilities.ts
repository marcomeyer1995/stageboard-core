import {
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
 * Resolves what the UI may show. Server-side plugins are judged by the heartbeat the
 * Host writes; client-side ones (WebMIDI is a browser API) by a local probe,
 * because no server can know whether *this* tablet has a foot switch attached.
 */
export function resolveCapabilities(
  installed: PluginInstallation[],
  health: PluginHealth,
  clientProbes: Record<CapabilityId, boolean>,
  now: number,
  /** The base capabilities an installed add-on implements (manifest `implements`, its `Addon` in the registry). */
  implementsOf: (pluginId: string) => readonly CapabilityId[] = () => [],
): Map<CapabilityId, CapabilityStatus> {
  const statuses = new Map<CapabilityId, CapabilityStatus>()

  for (const plugin of installed) {
    if (!plugin.enabled) continue

    for (const capability of plugin.capabilities) {
      const status = pluginStatus(plugin, capability, health, clientProbes, now)
      // A capability several plugins provide is available as soon as one of them works.
      if (status === 'available' || !statuses.has(capability)) {
        statuses.set(capability, status)
      }
    }

    // A base capability (`mixer`) it implements: offered as soon as the add-on is - a desk's add-on runs on the device the desk is plugged into, and
    // whether it answers shows when a fader moves, as for every cue to it (no probe can tell from here).
    for (const base of implementsOf(plugin.id)) {
      const status = plugin.runtime === 'device' ? 'available' : pluginStatus(plugin, base, health, clientProbes, now)
      if (status === 'available' || !statuses.has(base)) statuses.set(base, status)
    }
  }

  return statuses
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
  if (plugin.runtime === 'device') {
    return clientProbes[capability] ? 'available' : 'degraded'
  }

  const entry = health.plugins[plugin.id]
  // Nobody writes "offline" when the Host dies, so a stale heartbeat - or none
  // at all - is the only signal the tablets get. It has to count as offline.
  if (!entry || entry.status !== 'online') return 'degraded'
  if (now - entry.lastSeenAt > HEALTH_TIMEOUT_MS) return 'degraded'
  return 'available'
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
