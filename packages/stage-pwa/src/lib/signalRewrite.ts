import {
  behaviorWithoutSignal,
  countSignalRefs,
  crosspointsWithoutSignal,
  cuesWithoutSignal,
  rewriteSignalRefs,
  triggerConfigWithoutSignal,
  type LogicalDevice,
  type Song,
  type SongVariant,
} from 'shared-types'
import { randomId } from './id'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useDashboardsStore } from '../store/useDashboardsStore'
import { useKeybindingsStore } from '../store/useKeybindingsStore'
import { useMidiControllerRulesStore } from '../store/useMidiControllerRulesStore'
import { useOscInputRulesStore } from '../store/useOscInputRulesStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useSongsStore } from '../store/useSongsStore'
import { useStageMapStore } from '../store/useStageMapStore'
import { useSwitchesStore } from '../store/useSwitchesStore'

/** Where a signal is still used (#740 A3a, docs/31 §7a), counted per place - what the delete
 * dialog shows before it asks for the signal to rewrite to. */
export interface SignalUsage {
  /** Cues in song variants, and the songs they are in. */
  cues: number
  songs: string[]
  /** Switches, keys, MIDI/OSC controller buttons and Rig-Check commands using it (each once). */
  actions: number
  /** Trigger buttons on dashboards using it (each once). */
  widgets: number
  /** Matrix points of the stage map (setups and equipment defaults). */
  matrix: number
}

export const usageTotal = (u: SignalUsage) => u.cues + u.actions + u.widgets + u.matrix

const sum = (docs: readonly unknown[], id: string) => docs.reduce<number>((n, d) => n + countSignalRefs(d, id), 0)

/** Cues and the songs they sit in - pure, so it is testable without the stores. */
export function cueUsage(id: string, variants: readonly SongVariant[], songs: readonly Song[]): { cues: number; songs: string[] } {
  let cues = 0
  const titles: string[] = []
  for (const variant of variants) {
    const n = countSignalRefs(variant.cues, id)
    if (n === 0) continue
    cues += n
    const title = songs.find((s) => s.id === variant.songId)?.title ?? variant.songId
    if (!titles.includes(title)) titles.push(title)
  }
  return { cues, songs: titles }
}

/** How many of `items` use the signal `id` - each counted once, however often it names it (a
 * latching button names it for on and off). */
const using = (items: readonly unknown[], id: string) => items.filter((item) => countSignalRefs(item, id) > 0).length

/** Every place the band's data (and this device's keys) uses the signal `id`. */
export function signalUsage(id: string): SignalUsage {
  const map = useStageMapStore.getState()
  return {
    ...cueUsage(id, useSongVariantsStore.getState().variants, useSongsStore.getState().songs),
    actions:
      using(useSwitchesStore.getState().switches, id) +
      using(useKeybindingsStore.getState().bindings, id) +
      using(useMidiControllerRulesStore.getState().docs.flatMap((doc) => doc.rules), id) +
      using(useOscInputRulesStore.getState().docs.flatMap((doc) => doc.rules), id) +
      using(useBandSettingsStore.getState().settings.rigCheckCues ?? [], id),
    widgets: using(useDashboardsStore.getState().dashboards.flatMap((dashboard) => dashboard.widgets), id),
    matrix: sum([...map.setups, ...map.ownSetups, ...map.equipment, ...map.ownEquipment], id),
  }
}

/** Points every use of `from` to `to` and saves each changed document - before `from` is deleted. */
export async function rewriteSignal(from: string, to: string): Promise<void> {
  const each = async <T,>(docs: readonly T[], save: (doc: T) => Promise<unknown>) => {
    for (const doc of docs) {
      const next = rewriteSignalRefs(doc, from, to)
      if (next !== doc) await save(next)
    }
  }
  const map = useStageMapStore.getState()
  await each(useSongVariantsStore.getState().variants, useSongVariantsStore.getState().saveVariant)
  await each(useSwitchesStore.getState().switches, useSwitchesStore.getState().save)
  await each(useMidiControllerRulesStore.getState().docs, useMidiControllerRulesStore.getState().save)
  await each(useOscInputRulesStore.getState().docs, useOscInputRulesStore.getState().save)
  await each(useDashboardsStore.getState().dashboards, useDashboardsStore.getState().save)
  await each([useBandSettingsStore.getState().settings], useBandSettingsStore.getState().save)
  await each([...map.setups, ...map.ownSetups], map.saveSetup)
  await each([...map.equipment, ...map.ownEquipment], map.saveEquipment)
  // This device's own keys are a local list, not band documents.
  const bindings = useKeybindingsStore.getState().bindings
  const rewritten = rewriteSignalRefs(bindings, from, to)
  if (rewritten !== bindings) useKeybindingsStore.setState({ bindings: rewritten })
}

/** What "Verwendungen mit löschen" removes (#740 A3a, rules in shared-types signalRefs.ts) -
 * counted from the same plan that is then saved, so the dialog shows exactly what happens. */
export interface SignalRemoval {
  /** Song cues, and the songs they are in. */
  cues: number
  songs: string[]
  /** The Rig-Check's commands to the signal. */
  rigCheck: number
  /** Keys and MIDI/OSC controller buttons removed (their press/on/off was aimed at the signal, or
   * at a switch removed here). */
  triggers: number
  /** Switches removed. */
  switches: number
  /** Trigger buttons that stay on their dashboard without an action. */
  buttons: number
  /** Parts removed from triggers that stay: a release action, steps of a Folge. */
  parts: number
  /** Matrix points of the stage map (setups and equipment defaults). */
  matrix: number
}

export interface SignalRemovalPlan {
  removal: SignalRemoval
  /** Saves every changed document - before the signal itself is deleted. */
  apply: () => Promise<void>
}

/** Plans removing every use of the signal `id` from the band's data (and this device's keys). */
export function planSignalRemoval(id: string): SignalRemovalPlan {
  const removal: SignalRemoval = { ...cueUsage(id, useSongVariantsStore.getState().variants, useSongsStore.getState().songs), rigCheck: 0, triggers: 0, switches: 0, buttons: 0, parts: 0, matrix: 0 }
  const saves: (() => Promise<unknown>)[] = []

  const variants = useSongVariantsStore.getState()
  for (const variant of variants.variants) {
    const cues = cuesWithoutSignal(variant.cues, id)
    if (cues !== variant.cues) saves.push(() => variants.saveVariant({ ...variant, cues: [...cues] }))
  }

  const band = useBandSettingsStore.getState()
  const rigCheckCues = band.settings.rigCheckCues
  if (rigCheckCues) {
    const kept = cuesWithoutSignal(rigCheckCues, id)
    removal.rigCheck = rigCheckCues.length - kept.length
    if (kept !== rigCheckCues) saves.push(() => band.save({ ...band.settings, rigCheckCues: [...kept] }))
  }

  // Switches first: a trigger pointing to a removed switch goes with it.
  const switches = useSwitchesStore.getState()
  const goneSwitches = new Set<string>()
  for (const sw of switches.switches) {
    const after = behaviorWithoutSignal(sw.behavior, id)
    if (after.behavior === null) {
      goneSwitches.add(sw.id)
      removal.switches += 1
      saves.push(() => switches.remove(sw.id))
    } else if (after.behavior !== sw.behavior) {
      removal.parts += after.dropped
      const behavior = after.behavior
      saves.push(() => switches.save({ ...sw, behavior }))
    }
  }

  /** Rules (or keys) without the signal: removed or trimmed, counted. Same list when untouched. */
  const pruned = <R extends { behavior: Parameters<typeof behaviorWithoutSignal>[0] }>(rules: readonly R[]): R[] | null => {
    let changed = false
    const kept: R[] = []
    for (const rule of rules) {
      const after = behaviorWithoutSignal(rule.behavior, id, goneSwitches)
      if (after.behavior === null) {
        removal.triggers += 1
        changed = true
      } else if (after.behavior !== rule.behavior) {
        removal.parts += after.dropped
        kept.push({ ...rule, behavior: after.behavior })
        changed = true
      } else kept.push(rule)
    }
    return changed ? kept : null
  }
  const midi = useMidiControllerRulesStore.getState()
  for (const doc of midi.docs) {
    const rules = pruned(doc.rules)
    if (rules) saves.push(() => midi.save({ ...doc, rules }))
  }
  const osc = useOscInputRulesStore.getState()
  for (const doc of osc.docs) {
    const rules = pruned(doc.rules)
    if (rules) saves.push(() => osc.save({ ...doc, rules }))
  }
  // This device's own keys are a local list, not band documents.
  const bindings = pruned(useKeybindingsStore.getState().bindings)
  if (bindings) saves.push(async () => useKeybindingsStore.setState({ bindings }))

  const dashboards = useDashboardsStore.getState()
  for (const dashboard of dashboards.dashboards) {
    let changed = false
    const widgets = dashboard.widgets.map((widget) => {
      if (widget.type !== 'custom-trigger' || !widget.config) return widget
      const after = triggerConfigWithoutSignal(widget.config, id, goneSwitches)
      if (after.config === widget.config) return widget
      changed = true
      if (after.cleared) removal.buttons += 1
      removal.parts += after.dropped
      return { ...widget, config: after.config }
    })
    if (changed) saves.push(() => dashboards.save({ ...dashboard, widgets }))
  }

  const map = useStageMapStore.getState()
  for (const setup of [...map.setups, ...map.ownSetups]) {
    let changed = false
    const routing = Object.fromEntries(
      Object.entries(setup.routing).map(([equipmentId, points]) => {
        const kept = crosspointsWithoutSignal(points, id)
        if (kept !== points) {
          changed = true
          removal.matrix += points.length - kept.length
        }
        return [equipmentId, [...kept]]
      }),
    )
    if (changed) saves.push(() => map.saveSetup({ ...setup, routing }))
  }
  for (const equipment of [...map.equipment, ...map.ownEquipment]) {
    if (!equipment.routing) continue
    const kept = crosspointsWithoutSignal(equipment.routing.default, id)
    if (kept === equipment.routing.default) continue
    removal.matrix += equipment.routing.default.length - kept.length
    const routing = { ...equipment.routing, default: [...kept] }
    saves.push(() => map.saveEquipment({ ...equipment, routing }))
  }

  return {
    removal,
    apply: async () => {
      for (const save of saves) await save()
    },
  }
}

/** "Neues Gerät anlegen" (#740 A3a): a new signal of the same kind - same capability and add-on,
 * not yet bound to a device (the band sets that on the map) - named `name`, with every use of
 * `from` moved to it. Returns the new signal; `from` is deleted by the caller. */
export async function rewriteToNewSignal(from: LogicalDevice, name: string): Promise<LogicalDevice> {
  const created: LogicalDevice = { id: randomId(), name, capability: from.capability, pluginId: from.pluginId, executionTarget: null }
  await useLogicalDevicesStore.getState().save(created)
  await rewriteSignal(from.id, created.id)
  return created
}
