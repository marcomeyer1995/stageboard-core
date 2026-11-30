import { z } from 'zod'

/** The id of a device - a tablet or a host (`Device.id`, `hostId`). */
export const ExecutionTargetSchema = z.string().min(1)
export type ExecutionTarget = z.infer<typeof ExecutionTargetSchema>

/**
 * Who a binding's `executionTarget` points at. Hardware that sits on a host (a laptop's MIDI port, a host plug-in) is bound to that host's own id
 * (`hostId`, #964) - the same kind of id as a tablet's `Device.id` - and not to a reserved word.
 *
 * `hostIds`: the ids of the hosts the device knows (the one it talks to, the band's listed hosts). `deviceIds`: the band's roster. A tablet that is a
 * host has its device id as host id - a binding to it is its own output, not a host plug-in - so an id the roster knows is a device, whatever else it is.
 */
export interface TargetWorld {
  hostIds: readonly string[]
  deviceIds: readonly string[]
  /** The host this device talks to, once it has said who it is. */
  currentHostId?: string | undefined
}

/** The binding means "the host's own hardware or plug-in": a host id that no roster device carries. */
export function isHostTarget(target: string | null | undefined, world: TargetWorld): boolean {
  if (!target) return false
  return world.hostIds.includes(target) && !world.deviceIds.includes(target)
}

/** What a new binding to "the host's own hardware" stores: the id of the host that answers - none while no host has said who it is. */
export function hostTargetOf(world: TargetWorld): string | null {
  return world.currentHostId ?? null
}
