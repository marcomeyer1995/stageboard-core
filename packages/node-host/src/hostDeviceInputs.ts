import { LogicalDeviceSchema } from 'shared-types'
import type { AddonInfo, AddonMethods } from './addons/addonMethods.js'
import { allDocs, getDoc, type DatabaseDoc, type HostDatabases } from './database.js'
import { inputFor, type NativeMidi } from './nativeMidi.js'
import { midiTargetFromConfig } from './plugins/midiDevicePlugin.js'
import { workspaceDbName } from './workspaceProvisioning.js'

/**
 * MIDI devices plugged into this host whose add-on listens (`midiIn` in its manifest, docs/36 §5a) - a desk: what the device sends (a change on the
 * desk, the answer to a Get) goes to its add-on, whose state the host relays to the band (`onState`). When its port appears the add-on is told
 * (`connected`, with that one output granted) and may ask the device for its whole state. The same as a tablet does for a device plugged into it
 * (stage-pwa `useAddonDeviceInputs`). Kept current by a poll, like the MIDI controllers.
 */
export interface HostDeviceInputsOptions {
  database: HostDatabases
  workspaceId: string
  hostId: string
  midi: NativeMidi
  methods: Pick<AddonMethods, 'call' | 'contributes'>
  /** The add-ons this host knows (`allAddonInfos`). */
  addons: () => readonly AddonInfo[]
  log: { info: (msg: string, meta?: Record<string, unknown>) => void; error: (msg: string, meta?: Record<string, unknown>) => void }
  intervalMs?: number
}

export interface HostDeviceInputs {
  sync: () => Promise<void>
  stop: () => void
  /** The inputs listened on now, by Logical Device. */
  listening: () => Record<string, string>
}

const POLL_MS = 2000
/** How long incoming bytes are gathered into one `midiIn` call - a desk's NRPN comes as four messages, a full state as hundreds. */
const GATHER_MS = 10

export function createHostDeviceInputs(options: HostDeviceInputsOptions): HostDeviceInputs {
  const { database, workspaceId, hostId, midi, methods, log } = options
  const db = workspaceDbName(workspaceId)
  const active = new Map<string, { input: string; stop: () => void }>()
  let stopped = false

  const listeningAddon = (capability: string): AddonInfo | null =>
    options.addons().find((addon) => addon.midiDevice && addon.capabilities.includes(capability) && Object.prototype.hasOwnProperty.call(methods.contributes(addon.id)?.methods ?? {}, 'midiIn')) ?? null

  /** The devices on this host that listen, with their add-on, output port and channel. */
  async function wanted(): Promise<Map<string, { addonId: string; port: string; channel: number }>> {
    const docs = await allDocs<DatabaseDoc>(database, db, { startkey: 'logical-devices:', endkey: 'logical-devices:￰' })
    const out = new Map<string, { addonId: string; port: string; channel: number }>()
    for (const doc of docs) {
      const device = LogicalDeviceSchema.safeParse(doc)
      if (!device.success || device.data.executionTarget !== hostId) continue
      const addon = listeningAddon(device.data.capability)
      if (!addon) continue
      const target = midiTargetFromConfig(await getDoc<DatabaseDoc>(database, db, `device-transport-config:${hostId}:${device.data.id}`))
      if (target) out.set(device.data.id, { addonId: addon.id, port: target.port, channel: target.channel })
    }
    return out
  }

  function listen(deviceId: string, want: { addonId: string; port: string; channel: number }, input: string): void {
    let gathered: number[] = []
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = () => {
      timer = null
      const data = gathered
      gathered = []
      void methods.call(want.addonId, 'midiIn', { device: deviceId, data, midiChannel: want.channel }).catch(() => undefined)
    }
    const stop = midi.listen(input, (message) => {
      gathered.push(...message)
      timer ??= setTimeout(flush, GATHER_MS)
    })
    if (!stop) return // not plugged in (yet): the next pass tries again
    active.set(deviceId, { input, stop })
    log.info('MIDI device on this host: listening', { workspaceId, device: deviceId, input })
    void methods
      .call(want.addonId, 'connected', { device: deviceId, midiChannel: want.channel }, { grants: [`midi-out:${want.port}`] })
      .then((answer) => (answer.ok ? undefined : log.error('MIDI device on this host: asking for its state failed', { device: deviceId, code: answer.error.code })))
  }

  async function sync(): Promise<void> {
    if (stopped) return
    const want = await wanted()
    const inputs = midi.inputs() ?? []
    const inputOf = (port: string) => inputs[inputFor(port, inputs)]
    for (const [deviceId, current] of active) {
      const now = want.get(deviceId)
      if (!now || inputOf(now.port) !== current.input || !inputs.includes(current.input)) {
        current.stop()
        active.delete(deviceId)
      }
    }
    for (const [deviceId, entry] of want) {
      const input = inputOf(entry.port)
      if (!active.has(deviceId) && input) listen(deviceId, entry, input)
    }
  }

  const timer = setInterval(() => void sync().catch((err: unknown) => log.error('MIDI devices on this host: sync failed', { error: String(err) })), options.intervalMs ?? POLL_MS)
  timer.unref?.()
  void sync().catch((err: unknown) => log.error('MIDI devices on this host: sync failed', { error: String(err) }))

  return {
    sync,
    listening: () => Object.fromEntries([...active].map(([id, entry]) => [id, entry.input])),
    stop() {
      stopped = true
      clearInterval(timer)
      for (const entry of active.values()) entry.stop()
      active.clear()
    },
  }
}
