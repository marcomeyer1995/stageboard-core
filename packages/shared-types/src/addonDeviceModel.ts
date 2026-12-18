import { z } from 'zod'
import { CapabilityIdSchema } from './capability.js'
import { EquipmentKindSchema, PortSchema, RoutingSchema } from './stageMap.js'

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
