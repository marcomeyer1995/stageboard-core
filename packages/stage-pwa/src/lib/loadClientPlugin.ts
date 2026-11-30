import type { PluginInstallation } from 'shared-types'

const CACHE_NAME = 'stageboard-plugins'

/** The Cache API requires a real URL as its key, not an arbitrary string (`cache.put` throws
 * "Request scheme '...' is unsupported" otherwise, confirmed live) - a synthetic, never-fetched
 * `https://` URL under this app's own control satisfies that without meaning anything beyond
 * "this cache entry's identity". Still keyed by `id@version`, so a version bump is still
 * automatically a cache miss - no manual invalidation. */
function cacheKeyFor(plugin: Pick<PluginInstallation, 'id' | 'version'>): string {
  return `https://stageboard-plugin-cache.internal/${plugin.id}@${encodeURIComponent(plugin.version)}`
}

/** An add-on installed from its own repository: its client bundle is the host's checked copy
 * (`/addons/<id>/<version>/<file>`, docs/32 §12c) and it runs in the sandbox (#757). */
export function isRepositoryAddon(plugin: Pick<PluginInstallation, 'clientSource'>): boolean {
  return plugin.clientSource?.startsWith('/addons/') ?? false
}

export function resolveClientBundleUrl(
  plugin: Pick<PluginInstallation, 'id' | 'clientSource'>,
  hostUrl: string | null,
): string | null {
  // An add-on from its own repository (#852): the host keeps its files - only from there, never from elsewhere.
  if (!isRepositoryAddon(plugin) || !hostUrl) return null
  return `${hostUrl.replace(/\/$/, '')}${plugin.clientSource}`
}

/**
 * Fetches a plugin's client bundle once and caches it (Cache API, not a Service Worker - a
 * plain `caches.open`/`match`/`put` from page code is enough for a single on-demand resource,
 * no install/activate lifecycle needed). Keyed by `id@version`, so a version bump is
 * automatically a cache miss - no manual invalidation. The code then runs only in the add-on sandbox (#757), never in the page.
 */
export async function fetchClientBundle(
  plugin: Pick<PluginInstallation, 'id' | 'version' | 'clientSource'>,
  hostUrl: string | null,
): Promise<Blob | null> {
  const url = resolveClientBundleUrl(plugin, hostUrl)
  if (!url) return null

  const cache = await caches.open(CACHE_NAME)
  const cacheKey = cacheKeyFor(plugin)
  const cached = await cache.match(cacheKey)
  if (cached) return cached.blob()

  const response = await fetch(url)
  if (!response.ok) return null
  await cache.put(cacheKey, response.clone())
  return response.blob()
}
