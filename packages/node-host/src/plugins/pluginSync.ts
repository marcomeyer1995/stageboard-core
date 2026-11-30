import { API_VERSION_MISMATCH_CODE, apiVersionFits, HEALTH_TIMEOUT_MS, PluginInstallationSchema, type PluginInstallation } from 'shared-types'
import { allDocs, ensureDb, waitForChange, type HostDatabases } from '../database.js'
import { join } from 'node:path'
import { PLUGIN_CATALOG, pluginFactories } from './catalog.js'
import { addonRoot, keptManifest } from '../addons/addonStore.js'
import { setRepositoryAddons, type RepositoryAddon } from '../addons/addonMethods.js'
import { pluginHealth as healthStore } from 'sync-host'
import type { PluginRegistry } from './registry.js'

/** Comfortably inside HEALTH_TIMEOUT_MS, so a healthy server never looks stale. */
const HEARTBEAT_INTERVAL_MS = Math.floor(HEALTH_TIMEOUT_MS / 3)
const CHANGES_TIMEOUT_MS = 30_000

export interface PluginSyncOptions {
  database: HostDatabases
  workspaceId: string
  registry: PluginRegistry
  log: { info: (msg: string, meta?: Record<string, unknown>) => void
         error: (msg: string, meta?: Record<string, unknown>) => void }
}

export interface PluginSyncHandle {
  stop: () => void
  /** Exposed for tests and for an immediate pass at startup. */
  syncOnce: () => Promise<void>
  writeHeartbeat: () => Promise<void>
}

/** Plugin installations now live in the one shared per-workspace database (see #49
 * follow-up: consolidating away from one database per collection), alongside every
 * other document kind - `readInstallations`'s id-prefix range query below is what scopes
 * this read to just the installation docs. */
function workspaceDbName(workspaceId: string): string {
  return `stageboard-${workspaceId}`
}

const INSTALLATION_PREFIX = 'plugins:'

/** Only documents that parse are trusted - a half-replicated doc must not crash the host. */
export function readInstallations(docs: unknown[]): PluginInstallation[] {
  const installations: PluginInstallation[] = []
  for (const doc of docs) {
    const parsed = PluginInstallationSchema.safeParse(doc)
    if (parsed.success) installations.push(parsed.data)
  }
  return installations
}

/**
 * Splits off the installations written against another version of the add-on interface
 * (docs/32 §10, #756): those are never started - the band sees "does not match this StageBoard
 * version" through the health entry instead of a plugin that half works.
 */
export function splitByApiVersion(installations: PluginInstallation[]): { fits: PluginInstallation[]; mismatched: PluginInstallation[] } {
  const fits: PluginInstallation[] = []
  const mismatched: PluginInstallation[] = []
  for (const installation of installations) (apiVersionFits(installation) ? fits : mismatched).push(installation)
  return { fits, mismatched }
}

/**
 * Decides which plugins to start and stop, given what the band installed, what is already
 * running, and what this host build can actually construct. Pure, so the interesting
 * part of the sync needs no database to test.
 */
export function reconcile(
  installations: PluginInstallation[],
  registered: string[],
  catalog: string[],
): { toRegister: string[]; toUnregister: string[]; unavailable: string[] } {
  const wanted = new Set<string>()
  const unavailable: string[] = []

  for (const installation of installations) {
    if (!installation.enabled) continue
    // A device plugin (a MIDI device) runs on the device it is plugged into. This host starts one only when it has the device's add-on (#964), for
    // a device plugged in here; one it has no add-on for is a tablet's alone - not "unavailable".
    if (installation.runtime === 'device' && !catalog.includes(installation.id)) continue
    if (!catalog.includes(installation.id)) {
      unavailable.push(installation.id)
      continue
    }
    wanted.add(installation.id)
  }

  return {
    toRegister: [...wanted].filter((id) => !registered.includes(id)),
    toUnregister: registered.filter((id) => !wanted.has(id)),
    unavailable,
  }
}

/** The installed add-ons that are no built-in plug-in of this build, with the host's checked copy of their installed version - one that the host does
 * not keep (yet) is left out until it does. */
export async function repositoryAddonsOf(installations: readonly PluginInstallation[], root: string = addonRoot()): Promise<RepositoryAddon[]> {
  const found = await Promise.all(
    installations
      .filter((installation) => !(installation.id in PLUGIN_CATALOG))
      .map(async (installation): Promise<RepositoryAddon | null> => {
        const manifest = await keptManifest(root, installation.id, installation.version)
        return manifest ? { dir: join(root, installation.id, installation.version), manifest } : null
      }),
  )
  return found.filter((addon): addon is RepositoryAddon => addon !== null)
}

/**
 * Reconciles the plugins the band installed (replicated to us over the stage mesh) with the
 * plugins actually running in this host's registry, and writes a heartbeat into
 * healthStore.ts so every tablet can tell "installed" from "reachable right now" (docs/07) -
 * pushed out over `GET /plugin-health/:workspaceId/stream` (index.ts), not the database sync
 * (see #49 follow-up: a heartbeat has no offline/multi-master value).
 */
export function createPluginSync(options: PluginSyncOptions): PluginSyncHandle {
  const { database, workspaceId, registry, log } = options
  const workspaceDb = workspaceDbName(workspaceId)
  let stopped = false

  const pluginContext = { log }

  async function syncOnce(): Promise<void> {
    const { fits: installations, mismatched } = splitByApiVersion(
      readInstallations(
        await allDocs<unknown>(database, workspaceDb, {
          startkey: INSTALLATION_PREFIX,
          endkey: `${INSTALLATION_PREFIX}￰`,
        }),
      ),
    )
    for (const installation of mismatched) {
      healthStore.setEntry(workspaceId, installation.id, { status: 'error', lastSeenAt: Date.now(), message: API_VERSION_MISMATCH_CODE })
      log.error('Installed add-on was written against another add-on interface version - not started', { plugin: installation.id, apiVersion: installation.apiVersion })
    }
    // The add-ons this band installed from their own repositories run from the host's checked copy of the installed version, beside the built-in ones.
    const repository = await repositoryAddonsOf(installations)
    setRepositoryAddons(repository)
    const factories = pluginFactories(repository)
    const { toRegister, toUnregister, unavailable } = reconcile(
      installations,
      registry.list().map(({ name }) => name),
      Object.keys(factories),
    )

    for (const id of unavailable) {
      log.info('Ignoring installed plugin with no implementation on this server', { plugin: id })
    }
    for (const id of toRegister) {
      await registry.register(factories[id]!(), pluginContext)
      log.info('Registered plugin from replicated installation', { plugin: id })
    }
    for (const id of toUnregister) {
      await registry.unregister(id)
      log.info('Unregistered plugin - disabled or uninstalled', { plugin: id })
    }

  }

  async function writeHeartbeat(): Promise<void> {
    const now = Date.now()
    for (const { name } of registry.list()) {
      healthStore.setEntry(workspaceId, name, { status: 'online', lastSeenAt: now })
    }
  }

  async function watchChanges(): Promise<void> {
    let since = 'now'
    while (!stopped) {
      try {
        // Watches the whole shared workspace db now, not a plugins-only one - this wakes on
        // any document's change, not just plugin installs, so `syncOnce` runs a bit more
        // often than strictly necessary. Its own reconcile logic is cheap and idempotent
        // (a no-op unless the installation list actually changed), so this is a minor
        // efficiency note, not a correctness problem.
        const { lastSeq, changed } = await waitForChange(database, workspaceDb, since, CHANGES_TIMEOUT_MS)
        since = lastSeq
        if (changed && !stopped) await syncOnce()
      } catch (err) {
        // the database restarting or unreachable: back off, then keep watching.
        log.error('Plugin changes feed failed, retrying', { error: String(err) })
        await new Promise((resolve) => setTimeout(resolve, 5_000))
      }
    }
  }

  const heartbeat = setInterval(() => {
    writeHeartbeat().catch((err) => log.error('Heartbeat failed', { error: String(err) }))
  }, HEARTBEAT_INTERVAL_MS)

  async function start(): Promise<void> {
    await ensureDb(database, workspaceDb)
    await syncOnce()
    await writeHeartbeat()
    void watchChanges()
  }

  start().catch((err) => log.error('Plugin sync failed to start', { error: String(err) }))

  return {
    stop: () => {
      stopped = true
      clearInterval(heartbeat)
    },
    syncOnce,
    writeHeartbeat,
  }
}
