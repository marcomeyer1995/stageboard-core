import {
  AUDIO_OUTPUT,
  DEVICE_INFO_TIMEOUT_MS,
  HEALTH_TIMEOUT_MS,
  NATIVE_AUDIO_OUTPUT,
  appsOf,
  type DeviceInfo,
  type DeviceInfoEntry,
  type LatencyProfileDoc,
  type PluginHealth,
  type SilencedSource,
  type SignalFlow,
  type StageEquipment,
  type StageSetup,
  type VitalsIssue,
} from 'shared-types'
import type { StagePathState } from './stagePaths'

/** As StatusDot: red only for faults, `off` where nothing is known or nothing is to tell. */
export type LiveStatus = 'ok' | 'warning' | 'error' | 'off'

/** One finding, as a text key (`live.*` in hardware.json) with its values. */
export interface LiveNote {
  status: LiveStatus
  key: 'offline' | 'appClosed' | 'background' | 'notHere' | 'placeholder' | 'online' | 'vitals' | 'battery' | 'batteryLow' | 'clock' | 'outputMissing' | 'serverOnline' | 'serverOffline' | 'noServer' | 'driverOnline' | 'driverSilent' | 'driverError' | 'midiFound' | 'midiMissing' | 'midiUnknown' | 'midiUnstable'
  /** `issue`: a VitalsIssue (vitals); `name`: a driver's or a MIDI port's name; `pct`: battery;
   * `ms`: the band clock's uncertainty; `sources`: what stays silent (outputMissing). */
  issue?: VitalsIssue
  name?: string
  pct?: number
  ms?: number
  sources?: SilencedSource[]
}

export interface LiveState {
  status: LiveStatus
  notes: LiveNote[]
}

export interface LiveLinkState extends LiveState {
  /** The latency value of what runs over the cable (docs/31 §5) - the weakest of them; null when
   * nothing timed runs over it. */
  path: StagePathState | null
}

export interface StageLive {
  equipment: Record<string, LiveState>
  links: Record<string, LiveLinkState>
}

export interface StageLiveInput {
  /** The id the host goes by (`hostTargetOf`, #964); null while no host has said who it is. */
  hostApp?: string | null
  /** What stands in the setup. */
  equipment: readonly StageEquipment[]
  setup: StageSetup
  flows: readonly SignalFlow[]
  /** The Logical Devices that are not Klick/Track/Ansagen. `client`: its plugin runs on the
   * tablet the gear hangs on (MG-30, Kemper over WebMIDI) - no heartbeat of its own then. */
  outputs: readonly { id: string; name: string; pluginId: string | null; client?: boolean }[]
  /** The virtual port ids of Klick, Track and Ansagen. */
  builtInIds: readonly string[]
  deviceInfo: DeviceInfo
  /** Server time, ms. */
  now: number
  /** Whether the Host answers - null: none is set, or not asked yet. */
  hostReachable: boolean | null
  health: PluginHealth
  ownDeviceId: string
  /** What this device sees itself, fresher than its report - null when not known. */
  ownMidiOutputs: readonly string[] | null
  /** The sources this device keeps silent right now (its output plan), fresher than its report. */
  ownSilenced: readonly SilencedSource[]
  /** Device box id → the app in front there. */
  front: Readonly<Record<string, string>>
  profiles: readonly LatencyProfileDoc[]
  /** Links whose MIDI port keeps coming and going (`FlapTracker`, #1036): marked ✕ unstable. */
  unstableLinks?: ReadonlySet<string>
}

const RANK: Record<LiveStatus, number> = { off: 0, ok: 1, warning: 2, error: 3 }
const worst = (notes: readonly LiveNote[]): LiveStatus => notes.reduce<LiveStatus>((w, n) => (RANK[n.status] > RANK[w] ? n.status : w), 'off')

/** Below this without a charger the map warns - a tablet lasts a set from here, not a gig. */
export const BATTERY_WARN_PCT = 20

/** The band clock off (uncertain) by more than this shows yellow on the map (#1036). */
export const CLOCK_WARN_MS = 10

const VITALS_ERRORS: readonly VitalsIssue[] = ['audioFallback', 'audioMissing', 'memoryLow']

/** ● calibrated · ◐ by hand · ○ no value yet (docs/31 §5, as in the map panel's paths, DevicePaths). */
export const PATH_MARK: Record<StagePathState, string> = { measured: '●', manual: '◐', missing: '○' }

const PATH_RANK: Record<StagePathState, number> = { measured: 2, manual: 1, missing: 0 }

/** The map's virtual port of each of the app's own sources (DEFAULT_VIRTUAL_OUTPUTS). */
const SOURCE_OF_PORT: Readonly<Record<string, SilencedSource>> = { klick: 'click', track: 'track', ansagen: 'voice' }

/** The app that sends for a device box: the one in front, else its first (as mapRoute). */
function appOf(box: StageEquipment, front: Readonly<Record<string, string>>, hostApp: string | null): string | null {
  if (box.kind === 'host-computer') return hostApp
  const apps = appsOf(box, hostApp)
  const inFront = front[box.id]
  return inFront && apps.includes(inFront) ? inFront : (box.deviceId ?? apps[0] ?? null)
}

/**
 * Whether the MIDI port of each cable that names one is there on the sending device right now
 * (true/false), or not known (null: device offline, MIDI not used there yet). Cables without a
 * MIDI name are left out. The Host's own ports come from its own entry in the device info (`midiOutputs`, node-host
 * `hostSelfInfo.ts`), like a device's. Feeds the flapping detection (#1036) and the cable's own note.
 */
export function midiPresence(input: Pick<StageLiveInput, 'equipment' | 'setup' | 'deviceInfo' | 'now' | 'ownDeviceId' | 'ownMidiOutputs' | 'front' | 'hostApp'>): Map<string, boolean | null> {
  const { equipment, setup, deviceInfo, now, ownDeviceId, ownMidiOutputs, front } = input
  const hostApp = input.hostApp ?? null
  const byId = new Map(equipment.map((e) => [e.id, e]))
  const result = new Map<string, boolean | null>()
  for (const link of setup.links) {
    if (!link.midiName) continue
    const box = [byId.get(link.from.equipmentId), byId.get(link.to.equipmentId)].find((e) => e && (e.kind === 'stageboard' || e.kind === 'host-computer'))
    if (!box) continue
    const app = appOf(box, front, hostApp)
    const info = app ? deviceInfo.devices[app] : undefined
    const reported = info && now - info.lastSeenAt <= DEVICE_INFO_TIMEOUT_MS ? (info.midiOutputs ?? null) : null
    const seen = app === ownDeviceId && ownMidiOutputs ? ownMidiOutputs : reported
    result.set(link.id, seen === null ? null : seen.includes(link.midiName))
  }
  return result
}

/**
 * The live layer of the stage map (#747, docs/31 §9): what each device and each cable of a setup
 * reports right now. Pure - the map hands in what the stores know.
 *
 * - A StageBoard device: app open (its report is fresh), its condition (audio, band time, memory),
 *   battery. Not there counts as a fault: the check asks whether the stage is complete.
 * - The Host: answers or not.
 * - Other equipment: the driver (plugin) of every output that reaches it, and its MIDI port.
 * - A cable: its MIDI port is there on the sending device (red when not), and how good the
 *   latency value of what runs over it is.
 */
export function stageLive(input: StageLiveInput): StageLive {
  const { equipment, setup, flows, outputs, builtInIds, deviceInfo, now, hostReachable, health, ownDeviceId, ownSilenced, front, profiles } = input
  const hostApp = input.hostApp ?? null
  const byId = new Map(equipment.map((e) => [e.id, e]))
  const fresh = (id: string): DeviceInfoEntry | null => {
    const info = deviceInfo.devices[id]
    return info && now - info.lastSeenAt <= DEVICE_INFO_TIMEOUT_MS ? info : null
  }
  const result: StageLive = { equipment: {}, links: {} }
  /** What a device box keeps silent: this device from its own plan, others from a fresh report. */
  const silencedOf = (box: StageEquipment): SilencedSource[] => {
    if (box.kind !== 'stageboard') return []
    const app = appOf(box, front, hostApp)
    if (!app) return []
    return [...(app === ownDeviceId ? ownSilenced : (fresh(app)?.silenced ?? []))]
  }
  const linkNotes = new Map<string, LiveNote[]>()
  // A silenced source: the cable its signal leaves the device on is the one that does not play.
  for (const flow of flows) {
    const origin = byId.get(flow.originEquipmentId)
    const source = SOURCE_OF_PORT[flow.key.slice(flow.originEquipmentId.length + 1)]
    if (!origin || !source || !silencedOf(origin).includes(source)) continue
    // Every cable it leaves the device on - with a hub there are several on one socket (#813).
    for (const linkId of new Set(flow.hops.filter((h) => h.from.equipmentId === origin.id).map((h) => h.linkId))) {
      const list = linkNotes.get(linkId) ?? []
      const note = list.find((n) => n.key === 'outputMissing')
      if (note) note.sources = [...new Set([...(note.sources ?? []), source])]
      else list.push({ status: 'error', key: 'outputMissing', sources: [source] })
      linkNotes.set(linkId, list)
    }
  }
  const gearNotes = new Map<string, LiveNote[]>()
  const addGear = (id: string, note: LiveNote) => {
    const list = gearNotes.get(id) ?? []
    if (!list.some((n) => n.key === note.key && n.name === note.name)) list.push(note)
    gearNotes.set(id, list)
  }

  const presence = midiPresence(input)
  // Cables first: their MIDI port and path value, which also tell about the gear at the far end.
  for (const link of setup.links) {
    const notes: LiveNote[] = [...(linkNotes.get(link.id) ?? [])]
    const ends = [byId.get(link.from.equipmentId), byId.get(link.to.equipmentId)]
    const box = ends.find((e) => e && (e.kind === 'stageboard' || e.kind === 'host-computer'))
    const other = ends.find((e) => e && e !== box)
    if (link.midiName && box) {
      const seen = presence.get(link.id) ?? null
      const note: LiveNote = seen === null ? { status: 'off', key: 'midiUnknown', name: link.midiName } : seen ? { status: 'ok', key: 'midiFound', name: link.midiName } : { status: 'error', key: 'midiMissing', name: link.midiName }
      notes.push(note)
      if (other && note.status === 'error') addGear(other.id, note)
      // A port that keeps coming and going is the worse fault: it plays, then it does not.
      if (input.unstableLinks?.has(link.id)) {
        const unstable: LiveNote = { status: 'error', key: 'midiUnstable', name: link.midiName }
        notes.push(unstable)
        if (other) addGear(other.id, unstable)
      }
    }

    let path: StagePathState | null = null
    for (const flow of flows) {
      if (!flow.hops.some((h) => h.linkId === link.id)) continue
      const origin = byId.get(flow.originEquipmentId)
      if (!origin || (origin.kind !== 'stageboard' && origin.kind !== 'host-computer')) continue
      const app = appOf(origin, front, hostApp)
      if (!app) continue
      const virtualId = flow.key.slice(flow.originEquipmentId.length + 1)
      const own = profiles.filter((p) => p.deviceId === app && (builtInIds.includes(virtualId) ? p.output === AUDIO_OUTPUT || p.output === NATIVE_AUDIO_OUTPUT : p.output === virtualId))
      const state: StagePathState = own.length === 0 ? 'missing' : own.some((p) => p.source === 'measured') ? 'measured' : 'manual'
      if (path === null || PATH_RANK[state] < PATH_RANK[path]) path = state
    }
    result.links[link.id] = { status: worst(notes), notes, path }
  }

  // The driver of every output, at the gear its signal reaches first.
  for (const output of outputs) {
    if (!output.pluginId) continue
    const entry = health.plugins[output.pluginId]
    const fromHealth: LiveNote = !entry || now - entry.lastSeenAt > HEALTH_TIMEOUT_MS ? { status: 'error', key: 'driverSilent', name: output.name } : entry.status === 'online' ? { status: 'ok', key: 'driverOnline', name: output.name } : { status: 'error', key: entry.status === 'error' ? 'driverError' : 'driverSilent', name: output.name }
    for (const flow of flows) {
      if (flow.key.slice(flow.originEquipmentId.length + 1) !== output.id) continue
      const first = flow.hops[0]
      if (!first) continue
      const target = first.from.equipmentId === flow.originEquipmentId ? first.to.equipmentId : first.from.equipmentId
      // A driver on the tablet: running where that tablet sees the gear's MIDI port - what its
      // cable already says (device test 2026-11-12: the MG-30 played, yet "meldet sich nicht").
      if (output.client) {
        const port = result.links[first.linkId]?.notes.find((n) => n.key === 'midiFound' || n.key === 'midiMissing' || n.key === 'midiUnknown')
        if (port?.key === 'midiFound') addGear(target, { status: 'ok', key: 'driverOnline', name: output.name })
        continue
      }
      addGear(target, fromHealth)
    }
  }

  /**
   * Whether a device has a job in this setup (#815): a cable to anything but "Angemeldet" - the default listener that
   * only says whoever signs in there hears it there - or the band marked it as needed. A device without one that is
   * not here is "heute nicht dabei", not a fault: old boxes and devices left at home stay grey.
   */
  const hasJob = (e: StageEquipment): boolean =>
    e.needed === true ||
    setup.links.some((link) => {
      const otherId = link.from.equipmentId === e.id ? link.to.equipmentId : link.to.equipmentId === e.id ? link.from.equipmentId : null
      if (otherId === null) return false
      const listener = byId.get(otherId)?.listener
      return !(listener?.kind === 'signed-in' && appsOf(e, hostApp).includes(listener.deviceId))
    })

  for (const e of equipment) {
    const notes: LiveNote[] = []
    if (e.kind === 'host-computer') {
      notes.push(hostReachable === null ? { status: 'off', key: 'noServer' } : hostReachable ? { status: 'ok', key: 'serverOnline' } : { status: 'error', key: 'serverOffline' })
    } else if (e.kind === 'stageboard') {
      const apps = appsOf(e, hostApp)
      if (apps.length === 0) notes.push({ status: 'off', key: 'placeholder' })
      else {
        const app = appOf(e, front, hostApp)
        const info = (app ? fresh(app) : null) ?? apps.map(fresh).find((i) => i !== null) ?? null
        // This device is open - it is the one looking - even while its own report does not get
        // through (no Host, Wi-Fi gone): never "offline" for itself.
        const self = apps.includes(ownDeviceId)
        if (!info && self) {
          notes.push({ status: 'ok', key: 'online' })
          if (ownSilenced.length > 0) notes.push({ status: 'error', key: 'outputMissing', sources: [...ownSilenced] })
        } else if (!info) {
          // Its last word was "hidden" (minimised, swiped away): not in front, which may still be
          // fixed with a tap - orange, not the red of closed or gone (Marco 2026-11-12, #815).
          const last = (app ? deviceInfo.devices[app] : undefined) ?? apps.map((id) => deviceInfo.devices[id]).find((x) => x !== undefined)
          // On the network but the app closed is still not there for the show.
          const pinged = apps.some((id) => deviceInfo.devices[id]?.networkReachable === true)
          if (!hasJob(e)) notes.push({ status: 'off', key: 'notHere' })
          else if (last?.foreground === false) notes.push({ status: 'warning', key: 'background' })
          else notes.push({ status: 'error', key: pinged ? 'appClosed' : 'offline' })
        } else {
          notes.push({ status: 'ok', key: 'online' })
          const silenced = silencedOf(e)
          if (silenced.length > 0) notes.push({ status: 'error', key: 'outputMissing', sources: silenced })
          const issues = info.vitals?.issues ?? []
          const clockMs = info.vitals?.clockUncertaintyMs
          // The band clock as a number where the app reports one; "unsure" then is its warning.
          if (clockMs !== undefined && clockMs !== null) notes.push({ status: issues.includes('clockUnsure') || clockMs > CLOCK_WARN_MS ? 'warning' : 'ok', key: 'clock', ms: clockMs })
          for (const issue of issues) {
            if (issue === 'clockUnsure' && clockMs !== undefined && clockMs !== null) continue
            notes.push({ status: VITALS_ERRORS.includes(issue) ? 'error' : 'warning', key: 'vitals', issue })
          }
          if (info.battery) notes.push(!info.battery.charging && info.battery.pct < BATTERY_WARN_PCT ? { status: 'warning', key: 'batteryLow', pct: info.battery.pct } : { status: 'ok', key: 'battery', pct: info.battery.pct })
        }
      }
    }
    notes.push(...(gearNotes.get(e.id) ?? []))
    result.equipment[e.id] = { status: worst(notes), notes }
  }
  return result
}
