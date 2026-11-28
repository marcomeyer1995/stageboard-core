import { z } from 'zod'
import type { CapabilityId } from './capability.js'
import { HostMessageParamsSchema } from './hostMessage.js'

export interface PluginContext {
  log: {
    info: (msg: string, meta?: Record<string, unknown>) => void
    error: (msg: string, meta?: Record<string, unknown>) => void
  }
}

export interface IPlugin {
  name: string
  version: string
  /** What this plugin enables in the UI - the same vocabulary widgets declare in `requires`. */
  capabilities: CapabilityId[]
  init(context: PluginContext): Promise<void> | void
  shutdown?(): Promise<void> | void
}

export const ShowControlEventSchema = z.object({
  type: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).optional(),
  /** Ahead-of-time dispatch (docs/00 §4): a synchronized-clock timestamp (see
   * clockSync.ts's `getHostTime()`) to fire at, rather than immediately on receipt - the
   * Show Control Gateway delays the actual plugin trigger until this timestamp, absorbing
   * per-device network jitter instead of every tablet firing the instant its own packet
   * arrives. Gateway-only concern: stripped before the event reaches `IShowControlPlugin`. */
  scheduledAt: z.number().int().nonnegative().optional(),
  /** The Logical Device this event is meant for (#149) - picks the right one when several share a
   * capability (two Kempers). Absent: the first device with the capability, as before. */
  logicalDeviceId: z.string().min(1).optional(),
})
export type ShowControlEvent = z.infer<typeof ShowControlEventSchema>

export const ShowControlResultSchema = z.object({
  status: z.enum(['ok', 'error']),
  message: z.string().optional(),
  /** `message` as a code the device translates (#679, hostMessage.ts). */
  messageCode: z.string().optional(),
  messageParams: HostMessageParamsSchema.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})
export type ShowControlResult = z.infer<typeof ShowControlResultSchema>

/**
 * A hardware-facing plugin (mixer, lighting, ...) driven through the Show Control
 * Gateway. Real plugins wrap a device SDK/protocol; test/dev plugins can be pure
 * mocks (see docs/03_Developer_Experience.md's hardware-mock strategy) - the
 * gateway and every caller only ever depend on this interface, never on the
 * concrete hardware.
 */
export interface IShowControlPlugin extends IPlugin {
  trigger(event: ShowControlEvent): Promise<ShowControlResult> | ShowControlResult
}

/** An OSC message the Host received (#484, OSC as a trigger, docs/23 §4) - pushed to the
 * devices of the band whose hardware it serves. `at`: server time of arrival. */
export const OscInMessageSchema = z.object({
  address: z.string().min(1),
  args: z.array(z.union([z.number(), z.string(), z.boolean()])),
  at: z.number(),
})
export type OscInMessage = z.infer<typeof OscInMessageSchema>

/** A message from a MIDI controller plugged into a host (#964, docs/23 §7): the host reads the controller's input and pushes what it sends to the
 * devices of the band - the device that drives the show runs the controller's button rules, as for one plugged into a tablet. `device`: the
 * controller's Logical Device; `data`: the message (a channel message, at most 3 bytes); `at`: server time of arrival. */
export const MidiInMessageSchema = z.object({
  device: z.string().min(1),
  data: z.array(z.number().int().min(0).max(255)).min(1).max(3),
  at: z.number(),
})
export type MidiInMessage = z.infer<typeof MidiInMessageSchema>
