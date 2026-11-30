import type { IShowControlPlugin } from 'shared-types'
import { addonInfoOf, loadAddonInfos, type RepositoryAddon } from '../addons/addonMethods.js'
import type { AddonInfo } from '../addons/addonMethods.js'
import { createOscAddonPlugin } from '../addons/oscAddon.js'
import { createAddonPlugin } from './addonPlugin.js'
import { createMockLightingPlugin } from './mockLightingPlugin.js'
import { createMockMixerPlugin } from './mockMixerPlugin.js'
import { createMidiDeviceAddonPlugin } from './midiDevicePlugin.js'
import { OSC_PLUGIN_ID } from './oscPlugin.js'

/** A sale build leaves out the add-ons their manifest marks as legally risky (#546). */
export const SALE_BUILD = process.env.STAGEBOARD_SALE_BUILD === '1'

/**
 * The plug-ins this build knows how to construct, keyed by the id used in the replicated PluginInstallation documents. The test plug-ins are
 * written here; every add-on that provides a capability is made from its **manifest** (`plugins/addonPlugin.ts`), so the core keeps no list of add-ons.
 * Loading add-ons from a repository (#17) will add to this by the same route.
 */
export const PLUGIN_CATALOG: Record<string, () => IShowControlPlugin> = {
  'mock-mixer': createMockMixerPlugin,
  'mock-lighting': createMockLightingPlugin,
  ...Object.fromEntries(
    loadAddonInfos()
      .filter((info) => info.capabilities.length > 0 && !(SALE_BUILD && info.legalRisk))
      // A MIDI device's add-on gets the cues for a device of it plugged into this host; any other add-on is the registry's handle for its methods.
      .map((info) => [info.id, () => pluginOfAddon(info)] as const),
  ),
  // OSC sends show-control events through its add-on's method, so it brings a plug-in of its own.
  [OSC_PLUGIN_ID]: createOscAddonPlugin,
}

/** The plug-in the registry holds for an add-on that provides a capability: a MIDI device's add-on gets the cues for a device of it plugged into this
 * host; any other add-on is the registry's handle for its methods. */
function pluginOfAddon(info: AddonInfo): IShowControlPlugin {
  return info.midiDevice ? createMidiDeviceAddonPlugin(info) : createAddonPlugin(info)
}

/** The plug-ins this host can run for a band: the built-in ones, and one per installed repository add-on that provides a capability - the same way. */
export function pluginFactories(repository: readonly RepositoryAddon[]): Record<string, () => IShowControlPlugin> {
  const installed = repository
    .map((addon) => addonInfoOf(addon.manifest))
    .filter((info) => info.capabilities.length > 0 && !(info.id in PLUGIN_CATALOG) && !(SALE_BUILD && info.legalRisk))
  return { ...PLUGIN_CATALOG, ...Object.fromEntries(installed.map((info) => [info.id, () => pluginOfAddon(info)])) }
}
