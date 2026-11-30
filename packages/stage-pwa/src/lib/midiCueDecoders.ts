import { BUILTIN_ADDONS } from './addonUi/builtinAddons'
import type { LocalAddonMethods } from './addonWork/localMethods'
import { randomId } from './id'

/** A plugin event as a cue stores it (ShowCue's `type` + `payload`). */
export interface DecodedEvent {
  type: string
  payload?: Record<string, unknown>
}

/**
 * Turns the raw MIDI a device sends into the event that would make the device's add-on send the same thing back - so a recorded cue replays
 * unchanged and reads as 'Kemper Rig 3' rather than hex (#6). The inverse is the **add-on's** (`decode`, docs/36, #964): the same work script that
 * sends a device's MIDI reads it back, so the two tables cannot drift apart. Null for anything the add-on has no event for (realtime bytes, an
 * unmapped CC, another channel), which the recorder counts as ignored.
 *
 * One decoder belongs to one recording: an add-on may keep state between messages (the Kemper selects a rig with two - performance, then slot).
 * Messages are answered in the order they were sent (the add-on's Worker handles one message after another).
 */
export interface MidiDecoder {
  decode: (data: readonly number[]) => Promise<DecodedEvent | null>
}

/** The add-on that reads a device of `capability` back, or null. */
function decoderAddon(capability: string): string | null {
  return BUILTIN_ADDONS.find((addon) => addon.capabilities.includes(capability) && addon.contributes.methods.decode !== undefined)?.id ?? null
}

/** Whether a Logical Device of this capability can be recorded from: its add-on reads MIDI back. (The CQ-18T's NRPN and the Ui24R's WebSocket
 * traffic have no add-on that does, so they are not offered.) */
export function canDecodeCapability(capability: string): boolean {
  return decoderAddon(capability) !== null
}

const localMethods = (): Promise<LocalAddonMethods> => import('./addonWork/index').then((module) => module.localAddonMethods)

/** A decoder for `capability`, or null. `channel` is the device's 0-indexed MIDI channel; null accepts every channel (no channel configured). */
export function createMidiDecoder(capability: string, channel: number | null, methods: () => Promise<LocalAddonMethods> = localMethods): MidiDecoder | null {
  const addonId = decoderAddon(capability)
  if (!addonId) return null
  const recording = randomId()
  // Loaded once per recording, not per message: every message goes to the same add-on instance, so its state (a half rig change) holds.
  let loaded: Promise<LocalAddonMethods> | null = null
  return {
    async decode(data) {
      loaded ??= methods()
      const answer = await (await loaded).call(addonId, 'decode', { data: data.slice(0, 3), recording, ...(channel !== null ? { channel } : {}) })
      if (!answer.ok) return null
      const event = (answer.body as { event?: DecodedEvent | null }).event
      return event && typeof event.type === 'string' ? event : null
    },
  }
}
