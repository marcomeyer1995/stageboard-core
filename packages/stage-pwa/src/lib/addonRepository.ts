import { AddonCatalogSchema, DEFAULT_ADDON_LIST, addonRepositoryUrl, parseAddonRepository, PluginInstallationSchema, type AddonCatalog, type AddonCatalogEntry, type AddonListSource, type AddonReleaseManifest, type AddonSource, type PluginInstallation } from 'shared-types'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { getHostUrl } from './hostUrl'
import { createWorkspaceCollection } from './workspaceCollection'

/**
 * "Aus Repository installieren" (docs/32 §13 step 3, #852): the admin's device asks the host what a
 * repository offers, shows it, and after "Installieren" lets the host download and check it; then
 * it writes the band's documents - the installation (its client bundle from the host's copy) and
 * the add-on source.
 */

/** What the host's preview answers (node-host addonStore.ts `AddonPreview`). */
export interface RepositoryAddonPreview {
  repository: string
  publisher: string
  release: string
  downloadBytes: number
  manifest: AddonReleaseManifest
}

/** Publishers whose add-ons need no warning: StageBoard's own. The suggestion list (docs/32 §13a)
 * will add the confirmed ones. */
export const KNOWN_PUBLISHERS: readonly string[] = ['marcomeyer1995']

export function isKnownPublisher(publisher: string, confirmed = false): boolean {
  return confirmed || KNOWN_PUBLISHERS.some((known) => known.toLowerCase() === publisher.toLowerCase())
}

/** A failure the admin can read - the host's error code, or `offline` without a host. */
export class RepositoryAddonError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const sources = createWorkspaceCollection<AddonSource>('addon-sources')

async function callHost<T>(workspaceId: string, action: 'preview' | 'install' | 'catalog', body: object): Promise<T> {
  const base = getHostUrl()
  const workspace = useWorkspaceStore.getState().workspaces.find((w) => w.id === workspaceId)
  if (!base || !workspace?.username || !workspace.password) throw new RepositoryAddonError('offline')
  let response: Response
  try {
    response = await fetch(`${base.replace(/\/$/, '')}/workspaces/${encodeURIComponent(workspaceId)}/addons/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`${workspace.username}:${workspace.password}`)}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(action === 'preview' ? 30_000 : 180_000),
    })
  } catch {
    throw new RepositoryAddonError('offline')
  }
  if (response.status === 403) throw new RepositoryAddonError('not-admin')
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as { code?: string }
    throw new RepositoryAddonError(answer.code ?? `http-${response.status}`)
  }
  return (await response.json()) as T
}

export function previewRepositoryAddon(workspaceId: string, repository: string): Promise<RepositoryAddonPreview> {
  return callHost<RepositoryAddonPreview>(workspaceId, 'preview', { repository })
}

/** The band's installation from a release manifest: what an installation holds of the manifest - its files, scripts and contract stay in the host's
 * checked copy, which every device loads (one contract, #964) - and, on an update, the band's own state kept. */
export function installationFromManifest(manifest: AddonReleaseManifest, existing: PluginInstallation | undefined, now: number): PluginInstallation {
  return PluginInstallationSchema.parse({
    ...manifest,
    enabled: existing?.enabled ?? true,
    installedAt: existing?.installedAt ?? now,
    ...(existing?.settings !== undefined ? { settings: existing.settings } : {}),
  })
}

/** Lets the host download and check the version the admin saw, then writes the band's documents. */
export async function installRepositoryAddon(
  workspaceId: string,
  preview: RepositoryAddonPreview,
  existing: PluginInstallation | undefined,
  publisherConfirmed: boolean,
  putPlugin: (installation: PluginInstallation) => Promise<void>,
): Promise<PluginInstallation> {
  const previousVersion = existing && existing.version !== preview.manifest.version ? existing.version : undefined
  const answer = await callHost<{ keptVersions: string[] }>(workspaceId, 'install', {
    repository: preview.repository,
    expectedVersion: preview.manifest.version,
    ...(previousVersion ? { previousVersion } : {}),
  })
  const installation = installationFromManifest(preview.manifest, existing, Date.now())
  await putPlugin(installation)
  sources.switchWorkspace(workspaceId)
  await sources.put({
    id: preview.manifest.id,
    repository: preview.repository,
    installedVersion: preview.manifest.version,
    keptVersions: answer.keptVersions,
    lastCheckedAt: Date.now(),
    latestVersion: preview.manifest.version,
    publisherConfirmed: publisherConfirmed || isKnownPublisher(preview.publisher),
  })
  return installation
}

/** A permission in words (docs/32 §6) - what the admin agrees to before installing. */
export function permissionLabel(permission: string, t: (key: string, values?: Record<string, string>) => string): string {
  const [kind, ...rest] = permission.split(':')
  const target = rest.join(':')
  switch (kind) {
    case 'midi-out':
      return t('repo.perm.midiOut', { target })
    case 'midi-in':
      return t('repo.perm.midiIn', { target })
    case 'osc':
      return t('repo.perm.osc', { target })
    case 'http':
      return t('repo.perm.http', { target })
    case 'helper':
      return t('repo.perm.helper', { target })
    case 'audio-store':
      return t('repo.perm.audioStore')
    case 'songs':
      return target === 'write' ? t('repo.perm.songsWrite') : t('repo.perm.songsRead')
    default:
      return permission
  }
}

const lists = createWorkspaceCollection<AddonListSource>('addon-lists')

/** The band's own suggestion lists (#1035) - StageBoard's is always read and is not among them. */
export async function bandAddonLists(workspaceId: string): Promise<AddonListSource[]> {
  lists.switchWorkspace(workspaceId)
  return (await lists.getAll()).map(({ id, repository, addedAt }) => ({ id, repository, addedAt })).sort((a, b) => a.addedAt - b.addedAt)
}

/** Adds a suggestion list by its GitHub address; `bad-repository` when it is none. */
export async function addAddonList(workspaceId: string, address: string): Promise<AddonListSource> {
  const repository = parseAddonRepository(address)
  if (!repository) throw new RepositoryAddonError('bad-repository')
  const url = addonRepositoryUrl(repository)
  const source = { id: `${repository.owner}--${repository.repo}`.toLowerCase(), repository: url, addedAt: Date.now() }
  lists.switchWorkspace(workspaceId)
  await lists.put(source)
  return source
}

export async function removeAddonList(workspaceId: string, id: string): Promise<void> {
  lists.switchWorkspace(workspaceId)
  await lists.remove(id)
}

/** Every list the band reads: StageBoard's first, then the band's own. */
export const readListsOf = (own: readonly AddonListSource[]): string[] => [DEFAULT_ADDON_LIST, ...own.map((list) => list.repository).filter((url) => url !== DEFAULT_ADDON_LIST)]

/** The catalogue the host builds from these lists. */
export async function fetchAddonCatalog(workspaceId: string, from: readonly string[]): Promise<AddonCatalog> {
  const parsed = AddonCatalogSchema.safeParse(await callHost<unknown>(workspaceId, 'catalog', { lists: from }))
  if (!parsed.success) throw new RepositoryAddonError('other')
  return parsed.data
}

/** The native helpers an add-on needs (docs/32 §10), one per platform, by the name a person recognises: the program on a laptop or desktop,
 * the app's package on Android. */
export function addonHelpers(manifest: Pick<AddonReleaseManifest, 'helpers'>): { platform: 'desktop' | 'android'; name: string }[] {
  const helpers = manifest.helpers
  return [...(helpers?.desktop ? [{ platform: 'desktop' as const, name: helpers.desktop.program }] : []), ...(helpers?.android ? [{ platform: 'android' as const, name: helpers.android.package }] : [])]
}

/** Whether an add-on of the catalogue matches the search (name, id, capability, publisher, helper program). */
export function catalogMatches(entry: AddonCatalogEntry, query: string, capabilityText: (capabilities: readonly string[]) => string): boolean {
  const m = entry.manifest
  return textMatches(query, [m?.name, m?.id, entry.publisher, entry.repository, m ? capabilityText(m.capabilities) : undefined, ...(m ? addonHelpers(m).map((helper) => helper.name) : [])])
}

/** Every word of the search in one of these texts, case and accents ignored. */
export function textMatches(query: string, texts: ReadonlyArray<string | undefined>): boolean {
  const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const haystack = fold(texts.filter(Boolean).join(' '))
  return fold(query).split(/\s+/).filter(Boolean).every((word) => haystack.includes(word))
}
