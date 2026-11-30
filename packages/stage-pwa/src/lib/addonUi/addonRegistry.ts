import { create } from 'zustand'
import { AddonReleaseManifestSchema, ADDON_MANIFEST_FILE, type PluginInstallation } from 'shared-types'
import { addonFromManifest, BUILTIN_ADDONS, type Addon } from './builtinAddons'

/**
 * The add-ons this device knows (one contract, #964): the ones that ship with the app, and the ones its band installed from their own repositories -
 * whose files it reads from the host's checked copy of the installed version (`/addons/<id>/<version>/<file>`, docs/32 §12), never from the
 * internet. Both kinds are the same thing after that: the same manifest, the same Worker, the same methods, slots, decoders and device translators.
 */
interface AddonRegistryState {
  addons: readonly Addon[]
  /** id -> version of the repository add-ons loaded. */
  versions: Readonly<Record<string, string>>
}

export const useAddonRegistry = create<AddonRegistryState>(() => ({ addons: BUILTIN_ADDONS, versions: {} }))

/** The add-ons this device knows right now - for code that is not a component. */
export const knownAddons = (): readonly Addon[] => useAddonRegistry.getState().addons

export type FetchText = (url: string) => Promise<string | null>
const fetchText: FetchText = async (url) => {
  const response = await fetch(url).catch(() => null)
  return response?.ok ? response.text() : null
}

/** One repository add-on from the host's checked copy, or null while the host has it not (yet). */
export async function loadRepositoryAddon(id: string, version: string, hostUrl: string, get: FetchText = fetchText): Promise<Addon | null> {
  const base = `${hostUrl.replace(/\/$/, '')}/addons/${encodeURIComponent(id)}/${encodeURIComponent(version)}`
  const raw = await get(`${base}/${ADDON_MANIFEST_FILE}`)
  if (raw === null) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  const parsed = AddonReleaseManifestSchema.safeParse(json)
  if (!parsed.success || parsed.data.id !== id || parsed.data.version !== version) return null
  const manifest = parsed.data
  const script = async (file: string | undefined) => (file ? ((await get(`${base}/${encodeURIComponent(file)}`)) ?? '') : '')
  return addonFromManifest(manifest, await script(manifest.viewFile), await script(manifest.workFile))
}

/**
 * Brings the registry in line with what the band installed: every enabled installation that is no built-in add-on is loaded from the host (once per
 * version); one no longer installed goes. Without a host only the built-in ones are known.
 */
export async function syncRepositoryAddons(installed: readonly PluginInstallation[], hostUrl: string | null, get: FetchText = fetchText): Promise<void> {
  const builtIn = new Set(BUILTIN_ADDONS.map((addon) => addon.id))
  const wanted = installed.filter((installation) => installation.enabled && !builtIn.has(installation.id))
  const { versions, addons } = useAddonRegistry.getState()
  const kept = addons.filter((addon) => builtIn.has(addon.id) || wanted.some((installation) => installation.id === addon.id && versions[addon.id] === installation.version))
  const nextVersions: Record<string, string> = Object.fromEntries(Object.entries(versions).filter(([id, version]) => wanted.some((installation) => installation.id === id && installation.version === version)))
  const missing = hostUrl ? wanted.filter((installation) => nextVersions[installation.id] === undefined) : []
  const loaded = (await Promise.all(missing.map(async (installation) => ({ installation, addon: await loadRepositoryAddon(installation.id, installation.version, hostUrl!, get).catch(() => null) })))).filter(
    (found): found is { installation: PluginInstallation; addon: Addon } => found.addon !== null,
  )
  for (const { installation } of loaded) nextVersions[installation.id] = installation.version
  useAddonRegistry.setState({ addons: [...kept, ...loaded.map((found) => found.addon)], versions: nextVersions })
}
