import {
  CAPABILITIES,
  DEFAULT_VIRTUAL_OUTPUTS,
  virtualPortClass,
  virtualPortIsInput,
  virtualPortWidth,
  type LogicalDevice,
  type PluginInstallation,
  type VirtualPort,
} from 'shared-types'

/** Capabilities that are the built-in virtual outputs (DEFAULT_VIRTUAL_OUTPUTS) - their old
 * Logical Devices are not offered twice. */
export const BUILT_IN_CAPABILITIES: readonly string[] = [CAPABILITIES.clickTrack, CAPABILITIES.audioPlayback, CAPABILITIES.sectionAnnouncements]
export const BUILT_IN_IDS: readonly string[] = DEFAULT_VIRTUAL_OUTPUTS.map((v) => v.id)

/** The band's Logical Devices other than Klick, Track and Ansagen. */
export function bandDevicesOf(logicalDevices: readonly LogicalDevice[]): LogicalDevice[] {
  return logicalDevices.filter((d) => !BUILT_IN_CAPABILITIES.includes(d.capability))
}

/** The band's virtual ports: Klick, Track, Ansagen and every other Logical Device. */
export function stageVirtualPorts(logicalDevices: readonly LogicalDevice[]): VirtualPort[] {
  return [
    ...DEFAULT_VIRTUAL_OUTPUTS.map((v) => ({ id: v.id, name: v.name, signalClass: virtualPortClass(v.capability), input: false, width: virtualPortWidth(v.capability) })),
    ...bandDevicesOf(logicalDevices).map((d) => ({ id: d.id, name: d.name, signalClass: virtualPortClass(d.capability), input: virtualPortIsInput(d.capability), width: virtualPortWidth(d.capability) })),
  ]
}

/** What the live layer (stageLive) checks the drivers of: every band device with its plugin. `client`: the plugin runs
 * on the tablet the gear hangs on - no heartbeat of its own then. */
export function liveOutputsOf(logicalDevices: readonly LogicalDevice[], installed: readonly PluginInstallation[]): { id: string; name: string; pluginId: string | null; client: boolean }[] {
  return bandDevicesOf(logicalDevices).map((d) => ({ id: d.id, name: d.name, pluginId: d.pluginId, client: installed.find((p) => p.id === d.pluginId)?.runtime === 'device' }))
}
