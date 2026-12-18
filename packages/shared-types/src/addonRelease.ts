import { z } from 'zod'
import { ContributesSchema } from './addonContract.js'
import { DeviceModelSchema } from './addonDeviceModel.js'
import { BASE_CAPABILITIES } from './baseCapabilities.js'
import { AddonFileNameSchema, ADDON_MANIFEST_FILE, PluginInstallationSchema } from './pluginInstallation.js'

/**
 * An add-on from its own GitHub repository (docs/32 §13, #852; Marco 2026-11-14: one repository
 * per add-on, as HACS does). A repository's releases are the versions: the latest release that is
 * not a pre-release is the current one, its tag the version. Each release carries
 * `stageboard-addon.json` as an asset - the manifest below - so a version's manifest never changes
 * afterwards.
 */

export const AddonFileSchema = z.object({
  name: AddonFileNameSchema,
  /** SHA-256 of the file, lowercase hex - checked by the host before it keeps or serves the file. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Size in bytes - shown before installing, and a first check of the download. */
  size: z.number().int().nonnegative(),
})
export type AddonFile = z.infer<typeof AddonFileSchema>

/**
 * An add-on's manifest (docs/32 §3, docs/32): what a band's installation copies, what its scripts are and what it contributes. One format for
 * every add-on - a built-in one has it as `addons/<id>/manifest.json`, one from a repository as a release asset (`AddonReleaseManifestSchema`,
 * the same plus its files). The folder, the manifest and the band's installation go by the same `id`.
 */
export const AddonManifestSchema = PluginInstallationSchema.omit({ enabled: true, installedAt: true, settings: true }).extend({
  /**
   * The contract version the add-on speaks (`ADDON_CONTRACT_VERSION`, docs/32 §3, §12). An integer: StageBoard runs every protocol it knows and says so
   * when it does not. Absent on manifests written before the contract - the loader treats them as protocol 2.
   */
  protocol: z
    .number()
    .int()
    .min(1)
    .optional(),
  /** The view script (docs/32 §2): it runs in a Worker of every device that shows the add-on. One of `files` for a release. */
  viewFile: AddonFileNameSchema.optional(),
  /** The work script (docs/32 §2): it runs where `runsOn` is satisfied, in a sandbox of its own. One of `files` for a release. */
  workFile: AddonFileNameSchema.optional(),
  /** What the add-on contributes (docs/32 §3): methods, jobs, devices, UI slots, settings schema. Read through `parseContributes`, which keeps unknown kinds. */
  contributes: ContributesSchema.optional(),
  /** What is new in this version - shown with the update. */
  changes: z.string().max(4000).optional(),
  /** The oldest StageBoard version it runs on. */
  minStageBoard: z.string().optional(),
  /**
   * What the **jobs file** needs from the device that runs it (#962): only the power of the device decides where an add-on
   * runs. An add-on that needs Windows or Linux and cannot run on Android says so here; a device that does not fit does not run
   * it, says what is missing, and the job goes to a device that can (501). Absent: runs anywhere. Does not limit the device
   * file - that runs on every device.
   */
  runsOn: z
    .object({
      /** Node's `process.platform` names (`win32`, `linux`, `darwin`) and `android`. */
      platforms: z.array(z.string().min(1)).min(1).optional(),
      minCpuCores: z.number().int().positive().optional(),
      minMemoryMb: z.number().int().positive().optional(),
    })
    .optional(),
  /** It drives a MIDI device: a cue for a device of it plugged into a host goes to its `event` method, with that device's port (#964). */
  midiDevice: z.boolean().optional(),
  /**
   * It drives a device over a WebSocket (a network desk): StageBoard opens the connection to the address of the device's transport (`host`,
   * `port`) on the device it is routed to, hands every frame to `wsIn`, calls `connected` when it opens and `tick` every second while it is open,
   * and grants the add-on that one connection (`capability.ws-out`) while it serves a request for that device - never another address.
   */
  wsDevice: z.boolean().optional(),
  /**
   * The base capabilities it implements (`baseCapabilities.ts`): it understands their fixed vocabulary (`mixer.setLevel`, ...) in its `event`
   * method and translates it itself, so a widget that needs `mixer` can drive a device of it. Its own capabilities stay for what only it can do.
   */
  implements: z.array(z.enum(BASE_CAPABILITIES)).optional(),
  /** A device add-on's model for the stage map (docs/32 §8f, #1173): ports, routing, whether it sounds, its signal. Absent: the add-on brings no model. */
  model: DeviceModelSchema.optional(),
  /** It answers `/lookup/<id>/...`; `requiresInstall`: only for a band that installed it. */
  lookup: z.object({ requiresInstall: z.boolean() }).optional(),
  /** The background job type it is the worker of. */
  asyncJobType: z.enum(['audio-import', 'stem-separation', 'opus-convert']).optional(),
  /** Legally risky (#546): left out of a sale build. */
  legalRisk: z.boolean().optional(),
})
export type AddonManifest = z.infer<typeof AddonManifestSchema>

/** A release of an add-on from its own repository (docs/32 §13): its manifest plus every file of the version. */
export const AddonReleaseManifestSchema = AddonManifestSchema.extend({
  /** Every file of this version (the work and view scripts, assets). */
  files: z.array(AddonFileSchema).min(1),
}).refine((manifest) => !manifest.helpers?.android?.apk || manifest.files.some((file) => file.name === manifest.helpers?.android?.apk), {
  message: 'helpers.android.apk must be one of the files of the release',
  path: ['helpers', 'android', 'apk'],
})
export type AddonReleaseManifest = z.infer<typeof AddonReleaseManifestSchema>

/** `github.com/<owner>/<repo>` - also from a full URL with `https://`, `.git` or a trailing slash. */
export interface AddonRepository {
  owner: string
  repo: string
}

const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9_])?$/

export function parseAddonRepository(text: string): AddonRepository | null {
  const match = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text.trim())
  if (!match) return null
  const [, owner, repo] = match as unknown as [string, string, string]
  return NAME.test(owner) && NAME.test(repo) ? { owner, repo } : null
}

export function addonRepositoryUrl(repository: AddonRepository): string {
  return `https://github.com/${repository.owner}/${repository.repo}`
}

/** A version from a release tag: `v1.3.0` → `1.3.0`. */
export function versionFromTag(tag: string): string {
  return tag.replace(/^v/i, '')
}

/**
 * A band's add-on source (`addon-sources:<id>` in its database, docs/32 §13d): where the add-on
 * comes from and what the host keeps of it.
 */
export const AddonSourceSchema = z.object({
  id: z.string().min(1),
  repository: z.string().min(1),
  /** The version the band uses. */
  installedVersion: z.string().min(1),
  /** Versions the host keeps for this band - the installed one and the one before (rollback). */
  keptVersions: z.array(z.string().min(1)).default([]),
  /** When the host last looked for a newer release (ms), and what it found. */
  lastCheckedAt: z.number().int().nonnegative().optional(),
  latestVersion: z.string().optional(),
  /** The admin accepted the "unknown publisher" warning once for this repository. */
  publisherConfirmed: z.boolean().default(false),
})
export type AddonSource = z.infer<typeof AddonSourceSchema>

/** `POST /workspaces/:id/addons/preview` - an admin asks what a repository offers. */
export const AddonPreviewRequestSchema = z.object({ repository: z.string().min(1).max(300) })

/** `POST /workspaces/:id/addons/install` - `expectedVersion` is what the admin saw in the preview;
 * `previousVersion` the version installed before (kept for rollback). */
export const AddonInstallRequestSchema = AddonPreviewRequestSchema.extend({
  expectedVersion: z.string().min(1),
  previousVersion: z.string().min(1).optional(),
})

/**
 * A suggestion list (docs/32 §13a, #1035): a GitHub repository that names add-on repositories - one add-on per repository stays the rule,
 * a list only points to them. The file sits on the list repository's default branch.
 */
export const ADDON_LIST_FILE = 'stageboard-addons.json'

export const AddonListSchema = z.object({
  name: z.string().min(1).max(120),
  addons: z.array(z.object({ repository: z.string().min(1).max(300) })).max(500),
})
export type AddonList = z.infer<typeof AddonListSchema>

/** StageBoard's own suggestion list - every band reads it; the admin adds others. */
export const DEFAULT_ADDON_LIST = 'https://github.com/marcomeyer1995/stageboard-addons'

/** A suggestion list the band reads (`addon-lists:<id>` in its database) - added by the admin. */
export const AddonListSourceSchema = z.object({
  id: z.string().min(1),
  repository: z.string().min(1).max(300),
  addedAt: z.number().int().nonnegative(),
})
export type AddonListSource = z.infer<typeof AddonListSourceSchema>

/** `POST /workspaces/:id/addons/catalog` - the lists to read; the host answers the catalogue built from them. */
export const AddonCatalogRequestSchema = z.object({ lists: z.array(z.string().min(1).max(300)).min(1).max(20) })

/** One add-on of the catalogue: its repository and either what its latest release offers or why it could not be read. */
export const AddonCatalogEntrySchema = z.object({
  repository: z.string(),
  publisher: z.string(),
  /** The lists that name it. */
  lists: z.array(z.string()),
  manifest: AddonReleaseManifestSchema.optional(),
  error: z.string().optional(),
})
export type AddonCatalogEntry = z.infer<typeof AddonCatalogEntrySchema>

/** One list as the host read it: its name, when, or why not. */
export const AddonListStatusSchema = z.object({
  repository: z.string(),
  name: z.string().optional(),
  readAt: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
})
export type AddonListStatus = z.infer<typeof AddonListStatusSchema>

export const AddonCatalogSchema = z.object({ lists: z.array(AddonListStatusSchema), addons: z.array(AddonCatalogEntrySchema) })
export type AddonCatalog = z.infer<typeof AddonCatalogSchema>
