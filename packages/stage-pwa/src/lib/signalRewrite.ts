import {
  behaviorWithoutSignal,
  type CommandFilter,
  countSignalRefs,
  crosspointsWithoutSignal,
  cuesWithoutSignal,
  rewriteSignalRefs,
  triggerConfigWithoutSignal,
  type LogicalDevice,
  type PluginInstallation,
  type Song,
  type SongVariant,
} from 'shared-types'
import { randomId } from './id'
import { PLUGIN_CATALOG } from './pluginCatalog'
import { usePluginsStore } from '../store/usePluginsStore'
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

/** How a plan changes the uses (`planSignalChange`). */
export interface SignalChange {
  /** Which commands go, by type - all when absent. */
  only?: CommandFilter
  /** Matrix points are re-aimed by `rewrite`, not removed. */
  keepMatrix?: boolean
  /** Applied to every document after the removal: re-aims what is left. */
  rewrite?: <T>(doc: T) => T
}

/** Plans removing every use of the signal `id` from the band's data (and this device's keys). */
export function planSignalRemoval(id: string): SignalRemovalPlan {
  return planSignalChange(id, {})
}

/** Plans removing the uses of the signal `id` that `change.only` picks (all when absent) and
 * re-aiming the rest with `change.rewrite` - one pass over the band's data and this device's keys. */
export function planSignalChange(id: string, change: SignalChange): SignalRemovalPlan {
  const { only, keepMatrix = false } = change
  const rewrite = change.rewrite ?? (<T,>(doc: T) => doc)
  const goneCue = (cue: { targetLogicalDeviceId: string; type: string }) => cue.targetLogicalDeviceId === id && (!only || only(cue.type))
  const variantsNow = useSongVariantsStore.getState().variants
  const removal: SignalRemoval = {
    ...cueUsage(id, variantsNow.map((v) => ({ ...v, cues: v.cues.filter(goneCue) })), useSongsStore.getState().songs),
    rigCheck: 0,
    triggers: 0,
    switches: 0,
    buttons: 0,
    parts: 0,
    matrix: 0,
  }
  const saves: (() => Promise<unknown>)[] = []

  const variants = useSongVariantsStore.getState()
  for (const variant of variants.variants) {
    const cues = cuesWithoutSignal(variant.cues, id, only)
    const next = rewrite(cues !== variant.cues ? { ...variant, cues: [...cues] } : variant)
    if (next !== variant) saves.push(() => variants.saveVariant(next))
  }

  const band = useBandSettingsStore.getState()
  const rigCheckCues = band.settings.rigCheckCues
  if (rigCheckCues) {
    const kept = cuesWithoutSignal(rigCheckCues, id, only)
    removal.rigCheck = rigCheckCues.length - kept.length
    const next = rewrite(kept !== rigCheckCues ? { ...band.settings, rigCheckCues: [...kept] } : band.settings)
    if (next !== band.settings) saves.push(() => band.save(next))
  }

  // Switches first: a trigger pointing to a removed switch goes with it.
  const switches = useSwitchesStore.getState()
  const goneSwitches = new Set<string>()
  for (const sw of switches.switches) {
    const after = behaviorWithoutSignal(sw.behavior, id, new Set(), only)
    if (after.behavior === null) {
      goneSwitches.add(sw.id)
      removal.switches += 1
      saves.push(() => switches.remove(sw.id))
      continue
    }
    removal.parts += after.dropped
    const next = rewrite(after.behavior !== sw.behavior ? { ...sw, behavior: after.behavior } : sw)
    if (next !== sw) saves.push(() => switches.save(next))
  }

  /** Rules (or keys) without the signal: removed or trimmed, counted, re-aimed. Null when untouched. */
  const pruned = <R extends { behavior: Parameters<typeof behaviorWithoutSignal>[0] }>(rules: readonly R[]): R[] | null => {
    let changed = false
    const kept: R[] = []
    for (const rule of rules) {
      const after = behaviorWithoutSignal(rule.behavior, id, goneSwitches, only)
      if (after.behavior === null) {
        removal.triggers += 1
        changed = true
        continue
      }
      removal.parts += after.dropped
      const next = rewrite(after.behavior !== rule.behavior ? { ...rule, behavior: after.behavior } : rule)
      if (next !== rule) changed = true
      kept.push(next)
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
      const after = triggerConfigWithoutSignal(widget.config, id, goneSwitches, only)
      if (after.cleared) removal.buttons += 1
      removal.parts += after.dropped
      const next = rewrite(after.config !== widget.config ? { ...widget, config: after.config } : widget)
      if (next !== widget) changed = true
      return next
    })
    if (changed) saves.push(() => dashboards.save({ ...dashboard, widgets }))
  }

  const map = useStageMapStore.getState()
  for (const setup of [...map.setups, ...map.ownSetups]) {
    let changed = false
    const routing = Object.fromEntries(
      Object.entries(setup.routing).map(([equipmentId, points]) => {
        const kept = keepMatrix ? points : crosspointsWithoutSignal(points, id)
        if (kept !== points) {
          changed = true
          removal.matrix += points.length - kept.length
        }
        return [equipmentId, [...kept]]
      }),
    )
    const next = rewrite(changed ? { ...setup, routing } : setup)
    if (next !== setup) saves.push(() => map.saveSetup(next))
  }
  for (const equipment of [...map.equipment, ...map.ownEquipment]) {
    let next = equipment
    if (equipment.routing && !keepMatrix) {
      const kept = crosspointsWithoutSignal(equipment.routing.default, id)
      if (kept !== equipment.routing.default) {
        removal.matrix += equipment.routing.default.length - kept.length
        next = { ...equipment, routing: { ...equipment.routing, default: [...kept] } }
      }
    }
    next = rewrite(next)
    if (next !== equipment) {
      const saved = next
      saves.push(() => map.saveEquipment(saved))
    }
  }

  return {
    removal,
    apply: async () => {
      for (const save of saves) await save()
    },
  }
}

/** The add-on a new device is of - a catalogue entry. */
export interface NewDeviceKind {
  id: string
  capabilities: readonly string[]
}

/** "Neues Gerät anlegen" (#740 A3a): a new signal named `name`, of the add-on `kind` (absent: the
 * old one's), not yet bound to a device (the band sets that in its editor). The add-on is installed
 * when it is not yet. Every use of `from` moves to it - with `change` (another add-on: the
 * transformation's removals and rewrites, `signalTransform.ts`), else unchanged. `from` is deleted
 * by the caller. */
export async function rewriteToNewSignal(from: LogicalDevice, name: string, kind?: NewDeviceKind, change?: (to: string) => SignalChange): Promise<LogicalDevice> {
  const plugin = kind ? PLUGIN_CATALOG.find((p) => p.id === kind.id) : undefined
  if (plugin && !usePluginsStore.getState().installed.some((p) => p.id === plugin.id)) {
    await usePluginsStore.getState().install({ ...plugin, enabled: true, installedAt: Date.now() } as PluginInstallation)
  }
  const created: LogicalDevice = {
    id: randomId(),
    name,
    capability: kind?.capabilities[0] ?? from.capability,
    pluginId: kind ? kind.id : from.pluginId,
    executionTarget: null,
  }
  await useLogicalDevicesStore.getState().save(created)
  if (change) await planSignalChange(from.id, change(created.id)).apply()
  else await rewriteSignal(from.id, created.id)
  return created
}
