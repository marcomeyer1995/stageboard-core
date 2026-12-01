import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callMethod, type MethodResult, type MethodSandbox } from 'sync-host'
import { hostDeviceSockets } from '../deviceSockets.js'
import { AddonManifestSchema, parseContributes, type AddonError, type AddonManifest, type AsyncJob, type Contributes, stateFieldLookup, type StateField, type StateFieldLookup } from 'shared-types'
import { createCapabilities } from './capabilities.js'
import { helperRunnerFor } from './helpers.js'
import { sharedNativeMidi, type NativeMidi } from '../nativeMidi.js'
import { startNodeSandbox, type NodeSandbox } from './nodeSandbox.js'

/** What runs a helper for an add-on: this device's own programs (`helpers.ts`), or a test's stand-in. */
export type HelperRunFn = ReturnType<typeof helperRunnerFor>

/**
 * The add-ons this device can answer method calls for (docs/36 §3, #964): each one a work script in a sandbox of its own, with the methods its
 * manifest declared and the permissions the band confirmed. Everything about an add-on is its directory under `addons/` at the repository's root - `manifest.json` and
 * `work.js` - so a device that installs one from a repository (#17) registers the same two files. The device runs a method only if it has what the
 * add-on needs (its helpers); otherwise the answer says so and the caller can go to another device.
 */
export type Log = { info: (msg: string, meta?: Record<string, unknown>) => void; error: (msg: string, meta?: Record<string, unknown>) => void }

/** The add-ons that ship with a device, by directory. */
const ADDON_DIRS = ['cq18t-mixer', 'soundcraft-ui24r', 'mock-mixer', 'mock-lighting', 'youtube-download', 'metadata-lookup', 'ultimate-guitar-import', 'osc', 'piper-speech', 'stem-separation', 'kemper-profiler', 'nux-mg30', 'boss-rc500'] as const

/** An add-on's manifest, read and checked against the one format every add-on has (shared-types `AddonManifestSchema`). */
function readManifest(root: string, dir: string): AddonManifest {
  const parsed = AddonManifestSchema.safeParse(JSON.parse(readFileSync(join(root, dir, 'manifest.json'), 'utf8')))
  if (!parsed.success) throw new Error(`addons/${dir}/manifest.json: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`)
  return parsed.data
}

/** What the core needs to know about a built-in add-on without running it - read from its manifest, never from a table of ids kept in the core. */
export interface AddonInfo {
  /** The add-on's id - its folder, its manifest and the band's installation document all go by it. */
  id: string
  name: string
  /** The capabilities it gives the band - what the host registers for an installed add-on. */
  capabilities: string[]
  /** The base capabilities it implements (manifest `implements`). */
  implements: string[]
  legalRisk: boolean
  lookup: { requiresInstall: boolean } | null
  asyncJobType: AsyncJob['type'] | null
  /** The helper programs it needs (`helper:` permissions). */
  helpers: string[]
  /** It drives a MIDI device (manifest `midiDevice`). */
  midiDevice: boolean
  /** It drives a network device over a WebSocket (manifest `wsDevice`): the host holds the connection, the add-on sends through it. */
  wsDevice: boolean
  /** It takes a device's cues itself (an `event` method in its manifest): a MIDI device's with that device's port, any other's as they are. */
  events: boolean
}

/** What the core needs to know of an add-on, from its manifest. */
export function addonInfoOf(manifest: AddonManifest): AddonInfo {
  return {
    id: manifest.id,
    name: manifest.name,
    capabilities: manifest.capabilities,
    implements: manifest.implements ?? [],
    legalRisk: manifest.legalRisk === true,
    lookup: manifest.lookup ?? null,
    asyncJobType: manifest.asyncJobType ?? null,
    helpers: (manifest.permissions ?? []).filter((p) => p.startsWith('helper:')).map((p) => p.slice('helper:'.length)),
    midiDevice: manifest.midiDevice === true,
    wsDevice: manifest.wsDevice === true,
    events: Object.prototype.hasOwnProperty.call(parseContributes(manifest.contributes).contributes.methods, 'event'),
  }
}

/**
 * An add-on a band installed from its own repository (docs/32 §12): the host's checked copy of the installed version (`addonStore.ts`) - its folder
 * and its manifest. It takes its place beside the built-in ones: the same manifest, the same sandbox, the same methods (one contract, #964).
 */
export interface RepositoryAddon {
  dir: string
  manifest: AddonManifest
}

let repositoryAddons: readonly RepositoryAddon[] = []
const repositoryListeners = new Set<(addons: readonly RepositoryAddon[]) => void>()

/** The repository add-ons the band this host serves has installed (pluginSync.ts keeps it current). */
export function setRepositoryAddons(addons: readonly RepositoryAddon[]): void {
  repositoryAddons = addons
  for (const listener of repositoryListeners) listener(addons)
}
/** Hears when the installed repository add-ons change (the job runners register theirs). */
export function onRepositoryAddons(listener: (addons: readonly RepositoryAddon[]) => void): () => void {
  repositoryListeners.add(listener)
  return () => void repositoryListeners.delete(listener)
}
export const currentRepositoryAddons = (): readonly RepositoryAddon[] => repositoryAddons

/** The id of the installation that provides a capability on this build (the add-on's manifest says), or null. */
export const pluginIdProviding = (capability: string): string | null => allAddonInfos().find((info) => info.capabilities.includes(capability))?.id ?? null

/** The id of the installation that works a background job type, or null. */
export const pluginIdWorking = (jobType: AsyncJob['type']): string | null => allAddonInfos().find((info) => info.asyncJobType === jobType)?.id ?? null

/** The built-in add-ons' manifests (a read of files, no sandbox started). */
export function loadAddonInfos(root: string = defaultRoot, dirs: readonly string[] = ADDON_DIRS): AddonInfo[] {
  return dirs.map((dir) => addonInfoOf(readManifest(root, dir)))
}

/** Every add-on this host knows: the built-in ones and the installed repository ones. */
export function allAddonInfos(): AddonInfo[] {
  const builtIn = loadAddonInfos()
  return [...builtIn, ...repositoryAddons.filter((addon) => !builtIn.some((info) => info.id === addon.manifest.id)).map((addon) => addonInfoOf(addon.manifest))]
}

interface Entry {
  id: string
  workFile: string
  permissions: string[]
  helpers: string[]
  contributes: Contributes
  /** The base capabilities it implements (manifest `implements`): their state fields are its devices' too. */
  implements: string[]
}

// The add-ons sit at the repository's root (`addons/`): the app runs them too, they are not Node code. src/addons and dist/addons are both four levels below it.
const defaultRoot = fileURLToPath(new URL('../../../../addons/', import.meta.url))

/** What running an add-on needs: its work script, permissions, helpers and contract - from its folder and manifest. */
function entryOf(dir: string, manifest: AddonManifest): Entry {
  const permissions = manifest.permissions ?? []
  return {
    id: manifest.id,
    workFile: join(dir, manifest.workFile ?? 'work.js'),
    permissions,
    helpers: permissions.filter((p) => p.startsWith('helper:')).map((p) => p.slice('helper:'.length)),
    contributes: parseContributes(manifest.contributes).contributes,
    implements: manifest.implements ?? [],
  }
}

function loadEntries(root: string, dirs: readonly string[]): Map<string, Entry> {
  return new Map(dirs.map((dir) => entryOf(join(root, dir), readManifest(root, dir))).map((found) => [found.id, found]))
}

/** `callMethod`'s view of a Node sandbox: the contract's request with a timeout and progress. */
export function asMethodSandbox(sandbox: NodeSandbox): MethodSandbox {
  return { request: (method, body, timeoutMs, onProgress, grants) => sandbox.request(method, body, { timeoutMs, ...(onProgress ? { onProgress } : {}), ...(grants ? { grants } : {}) }) }
}

export interface AddonMethods {
  /** Whether this device has an add-on with that id (it may still lack the helper it needs - the call says so). */
  has(addonId: string): boolean
  /** What the add-on declared, for the slot and the checks around it. */
  contributes(addonId: string): Contributes | null
  /** `grants`: permissions for this one call only, StageBoard's own (a device's own target) - never the add-on's choice. */
  call(addonId: string, method: string, body: unknown, options?: { onProgress?: (fraction: number) => void; grants?: readonly string[] }): Promise<MethodResult>
  /** The state fields of the add-on's devices (docs/36 §5a): what they declared and what a base capability it implements defines - what a published
   * value is checked against. Null for an add-on this host does not know. */
  declaredState(addonId: string): StateFieldLookup | null
  /** Who hears the values an add-on's devices publish (`notify` topic `state`): which add-on and what it said, unchecked - the listener checks it against `declaredState`. */
  onState(listener: ((addonId: string, body: unknown) => void) | null): void
}

export interface AddonMethodsOptions {
  log?: Log
  /** The helpers an add-on gets instead of this device's own (a test stands in for Chrome, yt-dlp, Piper ...). */
  runHelper?: (addonId: string) => HelperRunFn | undefined
  /** Permissions on top of the manifest's, per add-on (a test points a look-up at a local host: that origin is declared like any other). */
  extraPermissions?: Record<string, string[]>
  /** What an add-on gets in `init`, per add-on. */
  settings?: Record<string, Record<string, unknown>>
  /** Where the add-on directories are, and which (a test brings its own add-ons; default: the ones that ship with the device). */
  root?: string
  dirs?: readonly string[]
  /** This machine's MIDI ports, for an add-on that drives a device plugged into it (`capability.midi-out`); default: the process's own. */
  midi?: NativeMidi
  /** The installed repository add-ons (a test brings its own); default: what pluginSync.ts keeps current. */
  repository?: () => readonly RepositoryAddon[]
}

export function createAddonMethods(options: AddonMethodsOptions = {}): AddonMethods {
  const builtIn = loadEntries(options.root ?? defaultRoot, options.dirs ?? ADDON_DIRS)
  let stateListener: ((addonId: string, body: unknown) => void) | null = null
  // By id and work file: a new version of a repository add-on runs in a sandbox of its own.
  const sandboxes = new Map<string, Promise<NodeSandbox>>()
  const entry = (id: string): Entry | undefined => {
    const own = builtIn.get(id)
    if (own) return own
    const installed = (options.repository ?? currentRepositoryAddons)().find((addon) => addon.manifest.id === id)
    return installed ? entryOf(installed.dir, installed.manifest) : undefined
  }

  const sandboxOf = (found: Entry): Promise<NodeSandbox> => {
    const key = `${found.id}:${found.workFile}`
    const running = sandboxes.get(key)
    const start = async (): Promise<NodeSandbox> => {
      const permissions = [...found.permissions, ...(options.extraPermissions?.[found.id] ?? [])]
      const runHelper = options.runHelper?.(found.id) ?? helperRunnerFor(found.helpers)
      return startNodeSandbox({
        addonFile: found.workFile,
        name: found.id,
        permissions,
        language: 'de',
        capabilities: createCapabilities({ permissions, helpers: runHelper, midi: options.midi ?? sharedNativeMidi(options.log), sockets: hostDeviceSockets }),
        ...(options.settings?.[found.id] ? { settings: options.settings[found.id]! } : {}),
        // Late-bound: the adapters create their sandboxes at import time, the host that listens exists later (`methods.onState(...)`).
        onState: (body: unknown) => stateListener?.(found.id, body),
        ...(options.log ? { log: options.log } : {}),
      })
    }
    // A sandbox that died is started again with the next call. A start that FAILED must not be remembered: the failed promise would answer every later
    // call with the same error for ever, even after the cause (a broken file, a missing helper) is gone.
    const attempt: Promise<NodeSandbox> = (running ? running.then((sandbox) => (sandbox.alive() ? sandbox : start())) : start()).catch((err: unknown) => {
      if (sandboxes.get(key) === attempt) sandboxes.delete(key)
      throw err
    })
    sandboxes.set(key, attempt)
    return attempt
  }

  return {
    has: (id) => entry(id) !== undefined,
    contributes: (id) => entry(id)?.contributes ?? null,
    declaredState: (id) => {
      const found = entry(id)
      return found ? stateFieldLookup(Object.assign({}, ...found.contributes.devices.map((device) => device.state)) as Record<string, StateField>, found.implements) : null
    },
    onState: (listener) => void (stateListener = listener),
    async call(id, method, body, callOptions) {
      const found = entry(id)
      if (!found) return { ok: false, error: { code: 'addon.unknown', message: `No add-on "${id}" on this device`, params: { addon: id } } satisfies AddonError }
      return callMethod(asMethodSandbox(await sandboxOf(found)), found.contributes, method, body, callOptions)
    },
  }
}

let shared: AddonMethods | null = null
/**
 * The one set of add-on sandboxes of this process: every adapter (look-ups, OSC, speech, stems) and the job watcher call through it, so an add-on runs
 * once. The first caller may bring the logger.
 */
export function sharedAddonMethods(log?: Log): AddonMethods {
  shared ??= createAddonMethods(log ? { log } : {})
  return shared
}
