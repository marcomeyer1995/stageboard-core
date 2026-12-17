import { rewriteSignalCommands, signalCommandUses, type CommandMapping, type FieldSource } from 'shared-types'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useDashboardsStore } from '../store/useDashboardsStore'
import { useKeybindingsStore } from '../store/useKeybindingsStore'
import { useMidiControllerRulesStore } from '../store/useMidiControllerRulesStore'
import { useOscInputRulesStore } from '../store/useOscInputRulesStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useSwitchesStore } from '../store/useSwitchesStore'
import type { CommandField, DeviceCommand } from './deviceCommands'
import type { SignalChange } from './signalRewrite'

/**
 * The transformation (#740 A3a, Marco 2026-12-16): a signal's uses move to a device of another
 * add-on, whose commands are its own - one row per command the uses send, and the band picks what
 * it becomes, or "Löschen". Nothing is guessed across add-ons: a field keeps its value only from
 * a field of the same name whose every value fits; anything else the band picks (from an old field
 * it chooses, or one value for all).
 */

type Payload = Record<string, unknown>

/** One command the signal's uses send, with how often and their payloads. */
export interface TransformRow {
  type: string
  /** The old command in the musician's words; null when its add-on does not describe it. */
  command: DeviceCommand | null
  payloads: Payload[]
}

/** What the band chose for a row. `fields`: per field of the new command, undefined = not chosen yet. */
export type TransformChoice =
  | { kind: 'unset' }
  | { kind: 'delete' }
  | { kind: 'map'; type: string; fields: Record<string, FieldSource | undefined> }

/** Every command the signal `id` is sent, from the band's data and this device's keys - in the
 * order first met, each with its old command (`commandsOld`: what the old device understands). */
export function transformRows(id: string, commandsOld: readonly DeviceCommand[]): TransformRow[] {
  const docs: unknown[] = [
    useSongVariantsStore.getState().variants,
    useBandSettingsStore.getState().settings.rigCheckCues ?? [],
    useSwitchesStore.getState().switches,
    useKeybindingsStore.getState().bindings,
    useMidiControllerRulesStore.getState().docs,
    useOscInputRulesStore.getState().docs,
    useDashboardsStore.getState().dashboards.flatMap((d) => d.widgets.filter((w) => w.type === 'custom-trigger')),
  ]
  const uses = signalCommandUses(docs, id)
  return [...uses.entries()].map(([type, payloads]) => ({ type, command: commandsOld.find((c) => c.type === type) ?? null, payloads }))
}

/** Whether `value` is a valid answer for `field`. */
export function fieldFits(field: CommandField, value: unknown): boolean {
  switch (field.kind) {
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
    case 'choice':
      return field.options.some((o) => o.value === value)
    case 'bool':
      return typeof value === 'boolean'
    case 'text':
      return value === undefined ? field.optional === true : typeof value === 'string' && (field.validate?.(value) ?? null) === null
  }
}

/** The old fields whose value fits `target` in every use - what "wie bisher" may offer. */
export function fittingSources(target: CommandField, row: TransformRow): string[] {
  const keys = row.command ? row.command.fields.map((f) => f.key) : [...new Set(row.payloads.flatMap((p) => Object.keys(p)))]
  return keys.filter((key) => row.payloads.some((p) => p[key] !== undefined) && row.payloads.every((p) => fieldFits(target, p[key])))
}

/** A choice for mapping `row` to `command`: each field from the old field of the same name when it
 * fits every use - else left for the band. */
export function mapTo(row: TransformRow, command: DeviceCommand): TransformChoice {
  const fields: Record<string, FieldSource | undefined> = {}
  for (const field of command.fields) fields[field.key] = fittingSources(field, row).includes(field.key) ? { from: field.key } : undefined
  return { kind: 'map', type: command.type, fields }
}

/** Where a row starts: the same command when the new add-on understands it (a base capability's,
 * `mixer.*`, or the same add-on's) - else nothing chosen. */
export function initialChoice(row: TransformRow, commandsNew: readonly DeviceCommand[]): TransformChoice {
  const same = commandsNew.find((c) => c.type === row.type)
  return same ? mapTo(row, same) : { kind: 'unset' }
}

/** The mapping a choice makes, or null while something is still open. An optional text may stay empty. */
export function choiceMapping(choice: TransformChoice, commandsNew: readonly DeviceCommand[]): CommandMapping | 'delete' | null {
  if (choice.kind === 'delete') return 'delete'
  if (choice.kind === 'unset') return null
  const command = commandsNew.find((c) => c.type === choice.type)
  if (!command) return null
  const fields: Record<string, FieldSource> = {}
  for (const field of command.fields) {
    const source = choice.fields[field.key]
    if (source) fields[field.key] = source
    else if (!(field.kind === 'text' && field.optional)) return null
  }
  return { type: command.type, fields }
}

/** The change for `rewriteToNewSignal`: the rows chosen "Löschen" go, the others are rewritten. Null while one is open. */
export function transformChange(from: string, choices: ReadonlyMap<string, TransformChoice>, commandsNew: readonly DeviceCommand[]): ((to: string) => SignalChange) | null {
  const deletes = new Set<string>()
  const mappings = new Map<string, CommandMapping>()
  for (const [type, choice] of choices) {
    const mapping = choiceMapping(choice, commandsNew)
    if (mapping === null) return null
    if (mapping === 'delete') deletes.add(type)
    else mappings.set(type, mapping)
  }
  return (to) => ({ only: (type) => deletes.has(type), keepMatrix: true, rewrite: (doc) => rewriteSignalCommands(doc, from, to, mappings) })
}
