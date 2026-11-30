import { z } from 'zod'
import type { StateField } from './addonContract.js'
import { CAPABILITIES, type CapabilityId } from './capability.js'

/**
 * Base capabilities (architecture review 2026-11-30, point 2): a fixed vocabulary that StageBoard's own widgets speak - "a mixer", "a light" -
 * whatever device is behind it. A device add-on keeps its own capability (`cq18t-control`: everything only that desk can do) and declares in its
 * manifest `implements: ["mixer"]`: it understands the events below and translates them itself. A widget that needs `mixer` then finds every
 * device whose add-on implements it, and sends it these events unchanged.
 */
export const BASE_CAPABILITIES = [CAPABILITIES.mixer, CAPABILITIES.lighting] as const
export type BaseCapabilityId = (typeof BASE_CAPABILITIES)[number]

export function isBaseCapability(capability: string): capability is BaseCapabilityId {
  return (BASE_CAPABILITIES as readonly string[]).includes(capability)
}

/** A desk's input channel, counted from 1 as printed on the desk. */
const ChannelSchema = z.number().int().min(1)

/** Where a level goes: the main mix, or a monitor/aux mix counted from 1 (the desk's "Out 3", "Aux 3" - an in-ear mix). */
export const MixTargetSchema = z.union([z.literal('main'), z.number().int().min(1)])
export type MixTarget = z.infer<typeof MixTargetSchema>

/** The `mixer` vocabulary: the level of one input on one mix, and a mute. A device says itself when a channel or mix is beyond what it has. */
export const MIXER_EVENTS = {
  /** The level of input `channel` on `mix`, in dB (the desk clamps it to its own range). */
  setLevel: 'mixer.setLevel',
  /** Mutes or unmutes input `channel`, or the main mix (`'main'`). */
  setMute: 'mixer.setMute',
} as const

export const MixerSetLevelSchema = z.object({ channel: ChannelSchema, mix: MixTargetSchema, db: z.number().finite() })
export type MixerSetLevel = z.infer<typeof MixerSetLevelSchema>

export const MixerSetMuteSchema = z.object({ channel: z.union([ChannelSchema, z.literal('main')]), muted: z.boolean() })
export type MixerSetMute = z.infer<typeof MixerSetMuteSchema>

/** The `lighting` vocabulary: a named scene. */
export const LIGHTING_EVENTS = {
  scene: 'lighting.scene',
} as const

/** The scenes StageBoard's own light widgets offer; a device maps each to what it has. */
export const LIGHTING_SCENES = ['full', 'dim', 'chase', 'color-change'] as const
export const LightingSceneSchema = z.object({ scene: z.string().min(1).max(100) })
export type LightingScene = z.infer<typeof LightingSceneSchema>

/** Every event of a base capability, with the schema of its payload. */
export const BASE_EVENT_PAYLOADS: Readonly<Record<string, z.ZodTypeAny>> = {
  [MIXER_EVENTS.setLevel]: MixerSetLevelSchema,
  [MIXER_EVENTS.setMute]: MixerSetMuteSchema,
  [LIGHTING_EVENTS.scene]: LightingSceneSchema,
}

/** What an add-on says it is and implements - the part of its manifest that routing reads. */
export interface Implementer {
  capabilities: readonly CapabilityId[]
  implements?: readonly CapabilityId[] | undefined
}

/**
 * The capabilities that serve `capability`: itself, and - for a base capability - every capability of an add-on that implements it. A widget
 * asking for `mixer` takes a device of any of these.
 */
export function capabilitiesServing(capability: CapabilityId, addons: readonly Implementer[]): CapabilityId[] {
  const serving = new Set<CapabilityId>([capability])
  if (isBaseCapability(capability)) for (const addon of addons) if (addon.implements?.includes(capability)) for (const own of addon.capabilities) serving.add(own)
  return [...serving]
}

/**
 * The state of a desk, in the `mixer` vocabulary (docs/36 §5a/§5b): what a desk add-on publishes for its device - from what the desk itself sends when
 * someone changes it (on the desk, in its own app) and from what StageBoard sent it - so every device of the band shows the desk as it really is.
 * - `level.<channel>.<mix>`: input `channel`'s level on `mix` (`main` or a monitor mix number), in dB; -200 stands for "off" (-inf).
 * - `mute.<channel>` / `mute.main`: whether it is muted.
 */
export const MIXER_STATE = {
  level: (channel: number, mix: MixTarget): string => `level.${channel}.${mix}`,
  mute: (channel: number | 'main'): string => `mute.${channel}`,
} as const

/** The lowest dB a level field holds - a fader all the way down. */
export const MIXER_LEVEL_OFF_DB = -200

const MIXER_LEVEL_KEY = /^level\.([1-9]\d{0,2})\.(main|[1-9]\d{0,2})$/
const MIXER_MUTE_KEY = /^mute\.(main|[1-9]\d{0,2})$/

/** The state field a base capability defines for `key`, if it defines one. */
export function baseStateField(base: CapabilityId, key: string): StateField | undefined {
  if (base !== CAPABILITIES.mixer) return undefined
  if (MIXER_LEVEL_KEY.test(key)) return { type: 'number', min: MIXER_LEVEL_OFF_DB, max: 20 }
  if (MIXER_MUTE_KEY.test(key)) return { type: 'boolean' }
  return undefined
}

/** Looks up the field a published key belongs to: what the add-on's devices declared, else what a base capability it implements defines. */
export type StateFieldLookup = (key: string) => StateField | undefined

export function stateFieldLookup(declared: Readonly<Record<string, StateField>>, implemented: readonly CapabilityId[] = []): StateFieldLookup {
  return (key) => (Object.prototype.hasOwnProperty.call(declared, key) ? declared[key] : undefined) ?? implemented.map((base) => baseStateField(base, key)).find((field) => field !== undefined)
}
