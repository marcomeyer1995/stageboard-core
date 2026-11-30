import type { AddonReleaseManifest, HostCapabilities } from 'shared-types'
import { unmetRequirement, type JobRunners } from 'sync-host'
import { builtinRunners, thisMachine } from './builtinRunners.js'
import { pluginFactories } from './plugins/catalog.js'
import { currentRepositoryAddons } from './addons/addonMethods.js'

/**
 * This device's capabilities (docs/25 §6, 2026-11-07; #962, #964): platform, power, database, and per job and per plugin of this
 * build whether it can run here and what it lacks - **derived from the runners the host has** (`builtinRunners.ts`), not from tables
 * kept here. Test plugins are left out. A Node machine does every job whose runner finds its tool - the same answer shape a tablet
 * gives, with other values.
 */
export function hostCapabilities(runners: JobRunners = builtinRunners(), catalog: readonly string[] = Object.keys(pluginFactories(currentRepositoryAddons()))): HostCapabilities {
  return runners.capabilities(thisMachine(), { plugins: catalog.filter((id) => !id.startsWith('mock-')), notBuilt: 'a runner for it on this host' })
}

/**
 * What this device lacks to run an add-on's work script (#962, step 4) - null when it can, or when the add-on has none (its view script
 * runs on every device, wherever the add-on was installed).
 */
export function addonHostNeeds(manifest: Pick<AddonReleaseManifest, 'workFile' | 'runsOn'>, capabilities: HostCapabilities = hostCapabilities()): string | null {
  return manifest.workFile ? unmetRequirement(manifest.runsOn, capabilities) : null
}
