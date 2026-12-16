import { countSignalRefs, rewriteSignalRefs, type Song, type SongVariant } from 'shared-types'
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
  /** Device actions of switches, keys, MIDI/OSC controller buttons and the Rig-Check. */
  actions: number
  /** Trigger buttons on dashboards. */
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

/** Every place the band's data (and this device's keys) uses the signal `id`. */
export function signalUsage(id: string): SignalUsage {
  const map = useStageMapStore.getState()
  return {
    ...cueUsage(id, useSongVariantsStore.getState().variants, useSongsStore.getState().songs),
    actions:
      sum(useSwitchesStore.getState().switches, id) +
      sum(useKeybindingsStore.getState().bindings, id) +
      sum(useMidiControllerRulesStore.getState().docs, id) +
      sum(useOscInputRulesStore.getState().docs, id) +
      countSignalRefs(useBandSettingsStore.getState().settings, id),
    widgets: sum(useDashboardsStore.getState().dashboards, id),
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
