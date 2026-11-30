import { createAsyncJobWatcher, type AsyncJobWatcherHandle, type AsyncJobWatcherOptions } from './asyncJobWatcher.js'
import type { HostDatabases } from './database.js'
import { createMidiWatcher, type MidiWatcherHandle } from './midiWatcher.js'
import { createPluginSync, type PluginSyncHandle } from './plugins/pluginSync.js'
import type { PluginRegistry } from './plugins/registry.js'
import { clearPersistedActiveWorkspace, readPersistedActiveWorkspace, writePersistedActiveWorkspace } from './activeWorkspaceStateStore.js'
import { createHostMidiControllers, type HostMidiControllers } from './hostMidiControllers.js'
import { createHostDeviceInputs, type HostDeviceInputs, type HostDeviceInputsOptions } from './hostDeviceInputs.js'
import { sharedNativeMidi } from './nativeMidi.js'
import type { MidiInMessage } from 'shared-types'

export interface WorkspaceHardwareControllerOptions {
  /** The id this host goes by (#964): what its watchers report under and what the band binds this host's hardware to. */
  hostId: string
  /** What this host can do (#964): handed to the job watcher, which takes only the jobs this host can do. */
  jobHost?: Pick<AsyncJobWatcherOptions, 'canDo' | 'hasPeers' | 'needsOf' | 'addonMethods'>
  /** Runs once the band's hardware is live (the host enters the band's device list here, #964). A failure is logged and never stops the activation. */
  afterActivate?: (workspaceId: string) => Promise<void>
  /** MIDI controllers plugged into this host (#964): what they send goes on the band's `midi-in` stream. Absent: not relayed. */
  midiIn?: { push: (workspaceId: string, message: MidiInMessage) => number }
  /** MIDI devices plugged into this host whose add-on listens (a desk, docs/36 §5a): what they send goes to their add-on. Absent: not listened to. */
  deviceInputs?: Pick<HostDeviceInputsOptions, 'methods' | 'addons'>
  database: HostDatabases
  registry: PluginRegistry
  log: {
    info: (msg: string, meta?: Record<string, unknown>) => void
    error: (msg: string, meta?: Record<string, unknown>) => void
  }
}

export interface WorkspaceHardwareController {
  /** Activates this box's hardware for `workspaceId` - always deactivates whichever workspace
   * was previously active first, so exactly one workspace's hardware ever runs at a time. */
  activate: (workspaceId: string) => Promise<void>
  /** Stops the currently active workspace's hardware, if any. Safe to call when nothing is
   * active. */
  deactivate: () => Promise<void>
  /** A band was deleted: if it is the active one its hardware stops, and the host forgets it as its active band (a restart starts with none). */
  forget: (workspaceId: string) => Promise<void>
  getActiveWorkspaceId: () => string | null
}

/**
 * The single owner of this box's "which workspace's hardware is currently live" state -
 * replaces the old inline, boot-only `if (process.env.STAGEBOARD_WORKSPACE)` block in
 * main() (2026-09-02 phantom-"band-a" fix) with something callable again while the process
 * keeps running, for the real-world case of one physical Host serving two of Marco's
 * own bands on different days, never at the same time.
 */
export function createWorkspaceHardwareController(
  options: WorkspaceHardwareControllerOptions,
): WorkspaceHardwareController {
  const { database, registry, log } = options

  let current: { workspaceId: string; sync: PluginSyncHandle; midiWatcher: MidiWatcherHandle; asyncJobs: AsyncJobWatcherHandle; midiControllers: HostMidiControllers | null; deviceInputs: HostDeviceInputs | null } | null = null

  async function deactivate(): Promise<void> {
    if (!current) return

    // sync.stop() (pluginSync.ts) only clears its own heartbeat interval - it never
    // unregisters anything, so without this loop the previous workspace's plugins would stay
    // registered (and visible in GET /plugins) forever after a switch.
    for (const { name } of registry.list()) {
      await registry.unregister(name)
    }

    current.sync.stop()
    current.midiWatcher.stop()
    current.midiControllers?.stop()
    current.deviceInputs?.stop()
    current.asyncJobs.stop()
    log.info('Deactivated workspace hardware', { workspaceId: current.workspaceId })
    current = null
  }

  async function activate(workspaceId: string): Promise<void> {
    await deactivate()

    const sync = createPluginSync({ database, workspaceId, registry, log })
    const midiWatcher = createMidiWatcher({ database, workspaceId, log, hostId: options.hostId })
    // #5: practice-track extraction only ever runs for whichever band's hardware is currently
    // active on this box - same one-workspace-at-a-time model everything else here already uses.
    const asyncJobs = createAsyncJobWatcher({ database, workspaceId, log, hostId: options.hostId, ...(options.jobHost ?? {}) })
    const midiControllers = options.midiIn ? createHostMidiControllers({ database, workspaceId, hostId: options.hostId, midi: sharedNativeMidi(log), push: options.midiIn.push, log }) : null
    const deviceInputs = options.deviceInputs ? createHostDeviceInputs({ database, workspaceId, hostId: options.hostId, midi: sharedNativeMidi(log), ...options.deviceInputs, log }) : null
    current = { workspaceId, sync, midiWatcher, asyncJobs, midiControllers, deviceInputs }

    writePersistedActiveWorkspace(workspaceId)
    log.info('Activated workspace hardware', { workspaceId })
    if (options.afterActivate) await options.afterActivate(workspaceId).catch((err: unknown) => log.error('After-activation step failed', { workspaceId, error: err instanceof Error ? err.message : String(err) }))
  }

  async function forget(workspaceId: string): Promise<void> {
    if (current?.workspaceId === workspaceId) await deactivate()
    if (readPersistedActiveWorkspace() === workspaceId) clearPersistedActiveWorkspace()
  }

  return {
    activate,
    deactivate,
    forget,
    getActiveWorkspaceId: () => current?.workspaceId ?? null,
  }
}
