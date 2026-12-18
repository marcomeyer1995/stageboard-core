import { arch, platform } from 'node:os'
import * as deviceInfoStore from './deviceInfoStore.js'
import type { NativeMidi } from './nativeMidi.js'

const REPORT_INTERVAL_MS = 5_000

export interface HostSelfInfoOptions {
  /** The id this host goes by (`STAGEBOARD_HOST_ID`, #964) - what the stage map's host-computer box resolves to. */
  hostId: string
  midi: NativeMidi
  /** Workspaces to report for besides every band a device has reported in (the one this host booted into). */
  extraWorkspaces?: () => readonly string[]
  now?: () => number
}

export interface HostSelfInfo {
  stop(): void
}

/**
 * One pass: the Host puts its own entry into the device info of every band it knows, like a device reporting itself (#1036, docs/31 §9):
 * today only the MIDI output ports it sees (`midiOutputs`), so the stage map's live layer can tell whether a cable's MIDI port on the
 * Host is there. In memory only, no database. `null` ports (no ALSA sequencer, #336) are reported as unknown, not as "none".
 */
export function reportHostSelf(options: HostSelfInfoOptions): void {
  const { hostId, midi } = options
  const now = options.now ?? (() => Date.now())
  const workspaces = new Set([...deviceInfoStore.allEntries().map((e) => e.workspaceId), ...(options.extraWorkspaces?.() ?? [])])
  if (workspaces.size === 0) return
  const midiOutputs = midi.outputs()?.slice(0, 64) ?? null
  for (const workspaceId of workspaces) {
    const before = deviceInfoStore.getSnapshot(workspaceId).devices[hostId]
    deviceInfoStore.setEntry(workspaceId, hostId, {
      ip: before?.ip ?? '127.0.0.1',
      os: `${platform()} ${arch()}`,
      environment: 'native',
      syncStatus: 'idle',
      lastSeenAt: now(),
      networkReachable: before?.networkReachable ?? true,
      hostname: before?.hostname ?? null,
      midiOutputs,
    })
  }
}

/** Reports now and every few seconds. A port that comes or goes shows within one interval. */
export function startHostSelfInfo(options: HostSelfInfoOptions): HostSelfInfo {
  const run = () => {
    try {
      reportHostSelf(options)
    } catch {
      // The Host's own report never takes the Host down.
    }
  }
  run()
  const interval = setInterval(run, REPORT_INTERVAL_MS)
  interval.unref()
  return { stop: () => clearInterval(interval) }
}
