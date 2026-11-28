import { CAPABILITIES, DeviceTransportConfigSchema, LEGACY_HOST_TARGET, LogicalDeviceSchema, type MidiInMessage } from 'shared-types'
import { allDocs, getDoc, type DatabaseConfig, type DatabaseDoc } from './database.js'
import type { NativeMidi } from './nativeMidi.js'
import { workspaceDbName } from './workspaceProvisioning.js'

/**
 * MIDI controllers plugged into this host (#964, docs/23 §7): a controller whose Logical Device runs on this host has its input port in the
 * transport config the band set up for this host. The host listens on that port and pushes what the controller sends on the band's `midi-in`
 * stream; the device that drives the show runs the controller's button rules - the same rules and rights as for a controller plugged into a
 * tablet (stage-pwa `useMidiControllers`). Only channel messages go out (no clock, no SysEx): a controller's buttons and pedals are notes, CCs and
 * program changes.
 *
 * Kept current by a poll (a controller set up, its port changed, a port plugged in or out), like the Discovery watcher.
 */
export interface HostMidiControllersOptions {
  database: DatabaseConfig
  workspaceId: string
  hostId: string
  midi: NativeMidi
  push: (workspaceId: string, message: MidiInMessage) => number
  log: { info: (msg: string, meta?: Record<string, unknown>) => void; error: (msg: string, meta?: Record<string, unknown>) => void }
  now?: () => number
  intervalMs?: number
}

export interface HostMidiControllers {
  /** One pass now: start and stop listeners to match the band's controllers on this host. */
  sync: () => Promise<void>
  stop: () => void
  /** The ports listened on now, by Logical Device (for tests and the log). */
  listening: () => Record<string, string>
}

const POLL_MS = 2000

export function createHostMidiControllers(options: HostMidiControllersOptions): HostMidiControllers {
  const { database, workspaceId, hostId, midi, log } = options
  const now = options.now ?? Date.now
  const db = workspaceDbName(workspaceId)
  const ours = (target: unknown) => target === hostId || target === LEGACY_HOST_TARGET
  const active = new Map<string, { port: string; stop: () => void }>()
  let stopped = false

  /** The controllers that run on this host, with the input port set up for each. */
  async function wanted(): Promise<Map<string, string>> {
    const docs = await allDocs<DatabaseDoc>(database, db, { startkey: 'logical-devices:', endkey: 'logical-devices:￰' })
    const out = new Map<string, string>()
    for (const doc of docs) {
      const device = LogicalDeviceSchema.safeParse(doc)
      if (!device.success || device.data.capability !== CAPABILITIES.midiController || !ours(device.data.executionTarget)) continue
      const read = (owner: string) => getDoc<DatabaseDoc>(database, db, `device-transport-config:${owner}:${device.data.id}`)
      const config = DeviceTransportConfigSchema.safeParse((await read(hostId)) ?? (await read(LEGACY_HOST_TARGET)))
      // On a host a port is named, not numbered: the id and the name are the same; the name next to it wins when both are there.
      const port = config.success ? (config.data.values.midiInputIdName || config.data.values.midiInputId)?.trim() : undefined
      if (port) out.set(device.data.id, port)
    }
    return out
  }

  function listen(deviceId: string, port: string): void {
    const stop = midi.listen(port, (message) => {
      const status = message[0]
      if (status === undefined || status < 0x80 || status >= 0xf0) return
      options.push(workspaceId, { device: deviceId, data: message.slice(0, 3), at: now() })
    })
    if (!stop) return // not plugged in (yet): the next pass tries again
    active.set(deviceId, { port, stop })
    log.info('MIDI controller on this host: listening', { workspaceId, device: deviceId, port })
  }

  async function sync(): Promise<void> {
    if (stopped) return
    const want = await wanted()
    const ports = new Set(midi.inputs() ?? [])
    for (const [deviceId, current] of active) {
      // Gone from the band, set to another port, or unplugged: stop, and listen again once it is back.
      if (want.get(deviceId) !== current.port || !ports.has(current.port)) {
        current.stop()
        active.delete(deviceId)
      }
    }
    for (const [deviceId, port] of want) if (!active.has(deviceId) && ports.has(port)) listen(deviceId, port)
  }

  const timer = setInterval(() => void sync().catch((err: unknown) => log.error('MIDI controllers on this host: sync failed', { error: String(err) })), options.intervalMs ?? POLL_MS)
  timer.unref?.()
  void sync().catch((err: unknown) => log.error('MIDI controllers on this host: sync failed', { error: String(err) }))

  return {
    sync,
    listening: () => Object.fromEntries([...active].map(([id, entry]) => [id, entry.port])),
    stop() {
      stopped = true
      clearInterval(timer)
      for (const entry of active.values()) entry.stop()
      active.clear()
    },
  }
}
