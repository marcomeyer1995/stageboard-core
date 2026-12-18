import { z } from 'zod'
import { CapabilityIdSchema } from './capability.js'
import type { LogicalDevice } from './logicalDevice.js'
import { EquipmentKindSchema, PortSchema, RoutingSchema, type EquipmentModel } from './stageMap.js'

/**
 * The signal a device add-on's gear brings (docs/32 §8f, docs/31 §6 step 4): the Logical Device that belongs to it. Putting the model on the stage
 * map creates it if it is missing (#1174); nothing is routed automatically.
 */
export const DeviceModelSignalSchema = z.object({
  /** The Logical Device's name - absent: the model's name. */
  name: z.string().min(1).optional(),
  /** What the signal can do - one of the add-on's `capabilities`. Absent: the first of them. */
  capability: CapabilityIdSchema.optional(),
})
export type DeviceModelSignal = z.infer<typeof DeviceModelSignalSchema>

/**
 * The `model` section of a device add-on's manifest (docs/32 §8f): what the gear looks like on the stage map. The same port model as the map's own
 * (`PortSchema`, #739), the same routing (`RoutingSchema`: fixed or free, with a default), and whether it sounds. An add-on without `model` brings
 * no model - nothing changes for it. Everything here is checked when the manifest is read, so a model never reaches the map half-valid.
 */
export const DeviceModelSchema = z
  .object({
    /** What the equipment list shows - absent: the add-on's name. */
    name: z.string().min(1).optional(),
    kind: EquipmentKindSchema,
    /** The gear turns MIDI into sound (a Kemper): a MIDI signal goes on as sound where its matrix routes a MIDI input to an audio output. */
    sounds: z.boolean().default(false),
    ports: z.array(PortSchema).min(1),
    /** Fixed (cannot be repatched) or free (the band ticks it, starting from `default`). `null`: the gear only listens. */
    routing: RoutingSchema.nullable().default(null),
    signal: DeviceModelSignalSchema.optional(),
  })
  .superRefine((model, ctx) => {
    const ids = new Set<string>()
    model.ports.forEach((port, index) => {
      if (ids.has(port.id)) ctx.addIssue({ code: 'custom', path: ['ports', index, 'id'], message: `port id "${port.id}" is used twice` })
      ids.add(port.id)
    })
    if (!model.routing) return

    if (model.routing.mode === 'fixed' && model.routing.default.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['routing', 'default'], message: 'a fixed routing needs its default - there is nothing to tick' })
    }
    model.routing.default.forEach((crosspoint, index) => {
      for (const end of ['from', 'to'] as const) {
        const point = crosspoint[end]
        if (point.kind === 'port' && !ids.has(point.portId)) {
          ctx.addIssue({ code: 'custom', path: ['routing', 'default', index, end], message: `the routing names port "${point.portId}", which the model does not have` })
        }
      }
    })
  })
export type DeviceModel = z.infer<typeof DeviceModelSchema>

/** What of an add-on the map needs to put its model on the stage. */
export interface DeviceModelAddon {
  id: string
  name: string
  capabilities: readonly string[]
  model?: DeviceModel | undefined
}

/**
 * The add-on's model as a map model (docs/31 §7 layer 2): id and `pluginId` are the add-on's id (so the map's plugin handling, #812, finds it), the
 * ports and routing are copied onto the equipment when it is added - a map stays readable when the add-on is gone. Null: the add-on brings no model.
 */
export function equipmentModelOfAddon(addon: DeviceModelAddon): EquipmentModel | null {
  const model = addon.model
  if (!model) return null
  return { id: addon.id, name: model.name ?? addon.name, kind: model.kind, source: 'plugin', pluginId: addon.id, sounds: model.sounds, ports: model.ports, routing: model.routing }
}

/**
 * The signal the model brings: its name (absent: the model's) and capability (absent: the add-on's first). Null where there is no model, or its
 * `signal.capability` is not one of the add-on's `capabilities` - the signal would be a capability the add-on cannot serve, so none is made.
 */
export function deviceModelSignal(addon: DeviceModelAddon): { name: string; capability: string } | null {
  const model = addon.model
  if (!model) return null
  const capability = model.signal?.capability ?? addon.capabilities[0]
  if (capability === undefined || !addon.capabilities.includes(capability)) return null
  return { name: model.signal?.name ?? model.name ?? addon.name, capability }
}

/** What is wrong between a model and its add-on (what the schema alone cannot see) - empty when all is well. */
export function deviceModelProblems(addon: DeviceModelAddon): string[] {
  if (!addon.model) return []
  const capability = addon.model.signal?.capability
  if (capability !== undefined && !addon.capabilities.includes(capability)) return [`signal.capability "${capability}" is not one of the add-on's capabilities`]
  if (capability === undefined && addon.capabilities.length === 0) return ['the model has a signal but the add-on has no capability to serve it']
  return []
}

/**
 * The Logical Device (signal) to create for one piece of equipment put on the map from the model: every box gets its own, so two Kemper boxes are
 * two signals the band routes apart. The name is the model's signal name, numbered where the band has it already ("Kemper", "Kemper 2", ...).
 * Null where the model brings no signal. Nothing is routed - the band patches it in the matrix.
 */
export function signalToCreate(addon: DeviceModelAddon, devices: readonly Pick<LogicalDevice, 'name'>[], id: string): LogicalDevice | null {
  const signal = deviceModelSignal(addon)
  if (!signal) return null
  const taken = new Set(devices.map((d) => d.name))
  let name = signal.name
  for (let n = 2; taken.has(name); n++) name = `${signal.name} ${n}`
  return { id, name, capability: signal.capability, pluginId: addon.id, executionTarget: null }
}
