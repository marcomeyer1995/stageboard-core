import { ADDON_LIST_FILE, AddonListSchema, addonRepositoryUrl, parseAddonRepository, type AddonCatalog, type AddonCatalogEntry, type AddonList, type AddonListStatus } from 'shared-types'
import { AddonError, GITHUB_API, previewAddon, type AddonDeps, type AddonPreview } from './addonStore.js'

/**
 * The add-on catalogue (docs/32 §12a, #1035): the host reads the band's suggestion lists - each a repository naming add-on repositories - and,
 * for every add-on they name, what its latest release offers. Devices get the catalogue from here; nothing is installed by reading it.
 * Answers are kept for an hour: GitHub allows a machine without a token 60 API calls an hour, one per list and one per add-on.
 */

const LIST_MAX_BYTES = 256 * 1024
export const CATALOG_TTL_MS = 60 * 60 * 1000
/** Add-ons read at the same time - a list of a hundred does not open a hundred connections. */
const PARALLEL = 4

interface Cached<T> {
  at: number
  value: T
}

export interface CatalogDeps extends AddonDeps {
  now?: () => number
  /** Kept answers, by repository URL - one per host, shared by its bands. */
  cache?: { lists: Map<string, Cached<AddonList | AddonError>>; addons: Map<string, Cached<AddonPreview | AddonError>> }
}

const sharedCache: NonNullable<CatalogDeps['cache']> = { lists: new Map(), addons: new Map() }

/** A suggestion list from its repository's default branch. */
export async function readAddonList(repositoryText: string, deps: AddonDeps = {}): Promise<AddonList> {
  const repository = parseAddonRepository(repositoryText)
  if (!repository) throw new AddonError('bad-repository', repositoryText)
  let response: Response
  try {
    response = await (deps.fetch ?? fetch)(`${deps.apiBase ?? GITHUB_API}/repos/${repository.owner}/${repository.repo}/contents/${ADDON_LIST_FILE}`, {
      headers: { accept: 'application/vnd.github.raw+json', 'user-agent': 'StageBoard' },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    throw new AddonError('unreachable', String(err))
  }
  if (response.status === 404) throw new AddonError('not-a-list', `no ${ADDON_LIST_FILE} in ${addonRepositoryUrl(repository)}`)
  if (!response.ok) throw new AddonError('unreachable', `HTTP ${response.status}`)
  const text = await response.text()
  if (text.length > LIST_MAX_BYTES) throw new AddonError('too-large', ADDON_LIST_FILE)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new AddonError('bad-manifest', 'not JSON')
  }
  const parsed = AddonListSchema.safeParse(json)
  if (!parsed.success) throw new AddonError('bad-manifest', parsed.error.issues[0]?.message)
  return parsed.data
}

async function cached<T>(map: Map<string, Cached<T | AddonError>>, key: string, now: number, read: () => Promise<T>): Promise<{ at: number; value: T | AddonError }> {
  const kept = map.get(key)
  if (kept && now - kept.at < CATALOG_TTL_MS) return kept
  const value = await read().catch((err: unknown) => {
    if (err instanceof AddonError) return err
    throw err
  })
  const entry = { at: now, value }
  map.set(key, entry)
  return entry
}

/** Runs `work` over `items`, `limit` at a time, keeping their order. */
async function inBatches<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++
        results[index] = await work(items[index]!)
      }
    }),
  )
  return results
}

/** The catalogue from these lists: each list's state, and each add-on they name once, with the lists that name it. */
export async function buildAddonCatalog(lists: readonly string[], deps: CatalogDeps = {}): Promise<AddonCatalog> {
  const now = (deps.now ?? Date.now)()
  const cache = deps.cache ?? sharedCache
  const statuses: AddonListStatus[] = []
  const named = new Map<string, string[]>()
  for (const text of lists) {
    const repository = parseAddonRepository(text)
    const url = repository ? addonRepositoryUrl(repository) : text
    if (statuses.some((s) => s.repository === url)) continue
    if (!repository) {
      statuses.push({ repository: url, error: 'bad-repository' })
      continue
    }
    const { at, value } = await cached(cache.lists, url, now, () => readAddonList(url, deps))
    if (value instanceof AddonError) {
      statuses.push({ repository: url, error: value.code })
      continue
    }
    statuses.push({ repository: url, name: value.name, readAt: at })
    for (const addon of value.addons) {
      const addonRepository = parseAddonRepository(addon.repository)
      if (!addonRepository) continue
      const addonUrl = addonRepositoryUrl(addonRepository)
      named.set(addonUrl, [...(named.get(addonUrl) ?? []), url])
    }
  }
  const addons = await inBatches([...named.entries()], PARALLEL, async ([url, from]): Promise<AddonCatalogEntry> => {
    const publisher = parseAddonRepository(url)!.owner
    const { value } = await cached(cache.addons, url, now, async () => (await previewAddon(url, deps)).preview)
    return value instanceof AddonError ? { repository: url, publisher, lists: from, error: value.code } : { repository: url, publisher, lists: from, manifest: value.manifest }
  })
  return { lists: statuses, addons }
}
