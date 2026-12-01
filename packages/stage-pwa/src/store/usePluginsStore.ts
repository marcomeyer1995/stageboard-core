import { coalesced } from '../lib/coalesced'
import type { LocalChangesHandle } from '../lib/localChanges'
import { create } from 'zustand'
import { DEFAULT_PLUGIN_HEALTH, type PluginHealth, type PluginInstallation } from 'shared-types'
import {
  getAllPlugins,
  pluginsChanges,
  putPlugin,
  removePlugin,
  switchPluginsWorkspace,
  type PluginInstallationDoc,
} from '../lib/pluginsDb'
import { isPlatformFeature, PLATFORM_FEATURES } from '../lib/platformFeatures'
import { subscribeToPluginHealth } from '../lib/pluginHealthStream'
import { getHostUrl } from '../lib/hostUrl'
import { catalogEntry } from '../lib/pluginCatalog'

/**
 * What an installation is on this device. A built-in add-on is what its manifest says now (its catalog entry, pluginCatalog.ts) - the band's document
 * only adds whether it is on, since when, and its settings; a copy written at install time never goes stale (2026-12-01: a band's mock mixer still
 * said capability `mixer`, version 0.0.1, after its manifest had moved on). An add-on from a repository is what its document says - the version the
 * band installed, written from that version's manifest.
 */
function toInstallation(doc: PluginInstallationDoc): PluginInstallation {
  const band = { enabled: doc.enabled, installedAt: doc.installedAt, ...(doc.settings ? { settings: doc.settings } : {}) }
  const builtIn = catalogEntry(doc.id)
  if (builtIn) return { ...builtIn, id: doc.id, ...band }
  return {
    id: doc.id,
    name: doc.name,
    version: doc.version,
    runtime: doc.runtime,
    capabilities: doc.capabilities,
    // A plugin installed before `transports`/`hardwareIds` existed (#100/#106) simply lacks the key.
    transports: doc.transports ?? [],
    hardwareIds: doc.hardwareIds ?? [],
    ...band,
    ...(doc.timing ? { timing: doc.timing } : {}),
    ...(doc.discoveryTrigger ? { discoveryTrigger: doc.discoveryTrigger } : {}),
    ...(doc.apiVersion !== undefined ? { apiVersion: doc.apiVersion } : {}),
    ...(doc.permissions ? { permissions: doc.permissions } : {}),
    ...(doc.helpers ? { helpers: doc.helpers } : {}),
  }
}

interface PluginsState {
  installed: PluginInstallation[]
  health: PluginHealth
  /** The first status from the Host has arrived - before that `health` is only the empty default. */
  healthReceived: boolean
  loaded: boolean
  init: (workspaceId: string) => Promise<void>
  install: (installation: PluginInstallation) => Promise<void>
  setEnabled: (id: string, enabled: boolean) => Promise<void>
  /** Merges into the plugin's band-wide settings (e.g. piper-speech's voice, #63). */
  updateSettings: (id: string, patch: Record<string, unknown>) => Promise<void>
  uninstall: (id: string) => Promise<void>
}

let changesHandle: LocalChangesHandle<PluginInstallation> | null = null
let unsubscribeHealth: (() => void) | null = null

/** What the band installed, and StageBoard's own features, which are always there (platformFeatures.ts). */
async function refresh(set: (partial: Partial<PluginsState>) => void) {
  const docs = await getAllPlugins()
  const installed = [...PLATFORM_FEATURES, ...docs.filter((doc) => !isPlatformFeature(doc.id)).map(toInstallation)]
  set({ installed })
  // The add-ons the band installed from their repositories come to this device from the host (one contract, #964).
  void import('../lib/addonUi/addonRegistry').then(({ syncRepositoryAddons }) => syncRepositoryAddons(installed, getHostUrl() ?? null)).catch(() => undefined)
}

export const usePluginsStore = create<PluginsState>((set, get) => ({
  installed: [...PLATFORM_FEATURES],
  health: DEFAULT_PLUGIN_HEALTH,
  healthReceived: false,
  loaded: false,
  init: async (workspaceId) => {
    changesHandle?.cancel()
    changesHandle = null
    unsubscribeHealth?.()
    unsubscribeHealth = null
    switchPluginsWorkspace(workspaceId)
    set({ installed: [...PLATFORM_FEATURES], health: DEFAULT_PLUGIN_HEALTH, healthReceived: false, loaded: false })

    await refresh(set)
    set({ loaded: true })

    changesHandle = pluginsChanges()
    changesHandle.on('change', coalesced(() => refresh(set)))

    unsubscribeHealth = subscribeToPluginHealth(workspaceId, (health) => set({ health, healthReceived: true }))
  },
  install: async (installation) => {
    await putPlugin(installation)
  },
  setEnabled: async (id, enabled) => {
    const existing = get().installed.find((plugin) => plugin.id === id)
    if (!existing) return
    await putPlugin({ ...existing, enabled })
  },
  updateSettings: async (id, patch) => {
    const existing = get().installed.find((plugin) => plugin.id === id)
    if (!existing) return
    await putPlugin({ ...existing, settings: { ...existing.settings, ...patch } })
  },
  uninstall: async (id) => {
    await removePlugin(id)
  },
}))
