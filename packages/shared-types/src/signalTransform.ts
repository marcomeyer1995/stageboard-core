/**
 * Moving a signal's uses to a device of another add-on (#740 A3a, Marco 2026-12-16: "ein
 * Transformationsdialog - welcher Befehl vom Kemper mit welchem Befehl vom MG30 ersetzt wird").
 * Commands are the add-on's own (`kemper.selectRig`, `mg30.selectPatch`, docs/32), so every
 * command type the uses send gets a replacement chosen by the band - or "Löschen", which removes
 * those uses with the rules of `signalRefs.ts` (`CommandFilter`). These helpers find the commands
 * and rewrite them; the choice is the dialog's.
 *
 * A command is any object aimed at the signal with a `type` and a `payload` - a song cue, a
 * Rig-Check command, a device action of a key, a controller button, a switch or a trigger button -
 * plus a trigger button of the earlier form (`commandType` + `commandPayloadJson`).
 */

type Payload = Record<string, unknown>

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

function legacyPayload(json: unknown): Payload {
  if (typeof json !== 'string') return {}
  try {
    const parsed: unknown = JSON.parse(json)
    return isObject(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** The command an object is, if it is one aimed at `id`. */
function commandOf(obj: Record<string, unknown>, id: string): { type: string; payload: Payload; legacy: boolean } | null {
  if (obj.targetLogicalDeviceId !== id) return null
  if (typeof obj.type === 'string') return { type: obj.type, payload: isObject(obj.payload) ? obj.payload : {}, legacy: false }
  if (obj.action === undefined && typeof obj.commandType === 'string') return { type: obj.commandType, payload: legacyPayload(obj.commandPayloadJson), legacy: true }
  return null
}

/** Every command aimed at the signal `id` in `value`, by type in the order first met - their payloads. */
export function signalCommandUses(value: unknown, id: string, into: Map<string, Payload[]> = new Map()): Map<string, Payload[]> {
  if (Array.isArray(value)) {
    for (const item of value) signalCommandUses(item, id, into)
    return into
  }
  if (!isObject(value)) return into
  const command = commandOf(value, id)
  if (command) {
    into.set(command.type, [...(into.get(command.type) ?? []), command.payload])
    return into
  }
  for (const child of Object.values(value)) signalCommandUses(child, id, into)
  return into
}

/** Where a field of the new command gets its value: a field of the old command, or one value for all. */
export type FieldSource = { from: string } | { value: unknown }

/** One old payload as a stable text - equal payloads (key order aside) have the same key, so a value used in
 * several cues is one entry of the value table (Marco 2026-12-18: "Patch 04" asked once). */
export function payloadKey(payload: Payload): string {
  return JSON.stringify(Object.fromEntries(Object.entries(payload).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))))
}

/** What an old command type becomes: the new type, each field's source, and - for the fields without
 * a source - the value the band chose for each old payload (`byPayload`, keyed by `payloadKey`). */
export interface CommandMapping {
  type: string
  fields: Readonly<Record<string, FieldSource>>
  byPayload?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/** The new command's payload from an old one's. A field whose source has no value is left out. */
export function mapPayload(payload: Payload, fields: Readonly<Record<string, FieldSource>>, byPayload?: CommandMapping['byPayload']): Payload {
  const next: Payload = {}
  for (const [key, source] of Object.entries(fields)) {
    const value = 'from' in source ? payload[source.from] : source.value
    if (value !== undefined) next[key] = value
  }
  for (const [key, value] of Object.entries(byPayload?.[payloadKey(payload)] ?? {})) if (value !== undefined) next[key] = value
  return next
}

/** `value` with every use of `from` moved to `to`: commands of a mapped type rewritten to their new
 * type and payload, other commands and matrix points only re-aimed. Same object when nothing uses
 * `from`. Commands chosen for "Löschen" are removed before (`signalRefs.ts`, `CommandFilter`). */
export function rewriteSignalCommands<T>(value: T, from: string, to: string, mappings: ReadonlyMap<string, CommandMapping>): T {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item: unknown) => {
      const rewritten = rewriteSignalCommands(item, from, to, mappings)
      if (rewritten !== item) changed = true
      return rewritten
    })
    return (changed ? next : value) as T
  }
  if (!isObject(value)) return value
  const command = commandOf(value, from)
  if (command) {
    const mapping = mappings.get(command.type)
    if (!mapping) return { ...value, targetLogicalDeviceId: to } as T
    const payload = mapPayload(command.payload, mapping.fields, mapping.byPayload)
    return (command.legacy
      ? { ...value, targetLogicalDeviceId: to, commandType: mapping.type, commandPayloadJson: JSON.stringify(payload) }
      : { ...value, targetLogicalDeviceId: to, type: mapping.type, payload }) as T
  }
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    const rewritten = (key === 'targetLogicalDeviceId' || key === 'virtualPortId') && child === from ? to : rewriteSignalCommands(child, from, to, mappings)
    if (rewritten !== child) changed = true
    next[key] = rewritten
  }
  return (changed ? next : value) as T
}
