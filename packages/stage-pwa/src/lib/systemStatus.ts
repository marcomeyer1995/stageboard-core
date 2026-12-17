import { LISTENER_KINDS, type StageEquipment } from 'shared-types'
import type { LiveNote, LiveStatus, StageLive } from './stageLive'

/** What the System status says besides the stage map's own findings (LiveNote): the Master in the Gig, an add-on fault. */
export interface SystemNote {
  status: LiveStatus
  key: 'noMaster' | 'masterHeld' | 'addonError'
  name?: string
}

export type StatusNote = LiveNote | SystemNote

const SYSTEM_KEYS: readonly string[] = ['noMaster', 'masterHeld', 'addonError'] satisfies SystemNote['key'][]

export function isSystemNote(note: StatusNote): note is SystemNote {
  return SYSTEM_KEYS.includes(note.key)
}

export type SystemStatusGroup = 'master' | 'host' | 'band' | 'gear' | 'addon'

export interface SystemStatusEntry {
  id: string
  group: SystemStatusGroup
  /** The name the band gave it - from the stage map or the add-on's display name, never an internal id. */
  name: string
  status: LiveStatus
  notes: StatusNote[]
}

export interface SystemStatusInput {
  /** The live layer of the Gig's setup (stageLive) - null while it is still being asked. */
  live: StageLive | null
  /** The band has no stage map yet: nothing to wait for. */
  noSetup?: boolean
  /** What stands in that setup. */
  equipment: readonly StageEquipment[]
  nameOf: (equipment: StageEquipment) => string
  /** In the Gig: who holds the Master (a device's name), null when nobody does. Outside the Gig: undefined. */
  master?: { holderName: string | null }
  /** Add-ons that drive no device on the map - shown only when they report a fault themselves (Marco, 2026-12-16). */
  addons: readonly { id: string; name: string; error: boolean }[]
}

export interface SystemStatus {
  /** The live layer has not answered yet. */
  loading: boolean
  /** The band has no stage map yet. */
  noSetup: boolean
  /** Everything, faults first. */
  entries: SystemStatusEntry[]
  /** What the widget shows: only faults and hints. */
  exceptions: SystemStatusEntry[]
  /** Devices on the map that report (not "heute nicht dabei") - "Alles da – n Geräte". */
  devices: number
  faults: number
  warnings: number
}

const STATUS_RANK: Record<LiveStatus, number> = { error: 0, warning: 1, ok: 2, off: 3 }
const GROUP_RANK: Record<SystemStatusGroup, number> = { master: 0, host: 1, band: 2, gear: 3, addon: 4 }

function groupOf(e: StageEquipment): SystemStatusGroup {
  return e.kind === 'host-computer' ? 'host' : e.kind === 'stageboard' ? 'band' : 'gear'
}

/**
 * The System status for a technician at the gig (#1148): the stage map's live layer (docs/31 §9) for the Gig's setup -
 * the map is the master -, plus the Master in the Gig and add-ons that report a fault. Equipment with nothing to report
 * (a DI box, a wedge, people) is left out. Pure.
 */
export function systemStatusEntries(input: SystemStatusInput): SystemStatus {
  const { live, equipment, nameOf, master, addons, noSetup = false } = input
  const entries: SystemStatusEntry[] = []

  if (master) {
    entries.push(
      master.holderName === null
        ? { id: 'master', group: 'master', name: '', status: 'error', notes: [{ status: 'error', key: 'noMaster' }] }
        : { id: 'master', group: 'master', name: master.holderName, status: 'ok', notes: [{ status: 'ok', key: 'masterHeld', name: master.holderName }] },
    )
  }

  if (live) {
    for (const e of equipment) {
      if (LISTENER_KINDS.includes(e.kind)) continue
      const state = live.equipment[e.id]
      if (!state || state.notes.length === 0) continue
      entries.push({ id: e.id, group: groupOf(e), name: nameOf(e), status: state.status, notes: state.notes })
    }
  }

  for (const addon of addons) {
    if (addon.error) entries.push({ id: `addon:${addon.id}`, group: 'addon', name: addon.name, status: 'error', notes: [{ status: 'error', key: 'addonError', name: addon.name }] })
  }

  entries.sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || GROUP_RANK[a.group] - GROUP_RANK[b.group] || a.name.localeCompare(b.name))
  const exceptions = entries.filter((e) => e.status === 'error' || e.status === 'warning')
  return {
    loading: live === null && !noSetup,
    noSetup,
    entries,
    exceptions,
    devices: entries.filter((e) => (e.group === 'host' || e.group === 'band' || e.group === 'gear') && e.status !== 'off').length,
    faults: exceptions.filter((e) => e.status === 'error').length,
    warnings: exceptions.filter((e) => e.status === 'warning').length,
  }
}
