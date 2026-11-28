import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { CAPABILITIES, isHostTarget, MidiInMessageSchema, type DeviceTransportConfig, type LogicalDevice, type TargetWorld } from 'shared-types'
import { getHostUrl } from './hostUrl'
import { useTargetWorld } from './targetWorld'
import { drivesAutomation, useShowStateStore } from '../store/useShowStateStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { getDeviceId } from './deviceId'
import { decodeMidiButton, matchMidiRule, type MidiButtonEvent, type MidiControllerRulesDoc } from './midiControllerRules'
import { useShowModeOnDemand } from './showMode'
import { pressTrigger, releaseTrigger } from './triggerPress'
import { claimedMidiInputs } from './webMidi'
import { getMidiAccess } from './webMidiOutput'
import { useDeviceTransportConfigStore } from '../store/useDeviceTransportConfigStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { useMidiControllerRulesStore } from '../store/useMidiControllerRulesStore'

/** "Knöpfe belegen" waits for a button: while set, a press goes here instead of to the rules. */
export const midiLearn: { capture: ((logicalDeviceId: string, event: MidiButtonEvent) => void) | null } = { capture: null }

/** A device learning a button of a controller plugged into a host: it keeps the host's `midi-in` stream open while it learns. */
export const useHostMidiLearning = create<{ learning: boolean; set: (learning: boolean) => void }>((set) => ({ learning: false, set: (learning) => set({ learning }) }))

/** The MIDI-Controller devices plugged into a host of the band (#964): the host pushes what they send on its `midi-in` stream. */
export function hostMidiControllers(devices: readonly LogicalDevice[], world: TargetWorld): LogicalDevice[] {
  return devices.filter((d) => d.capability === CAPABILITIES.midiController && isHostTarget(d.executionTarget, world))
}

/** The MIDI-Controller devices plugged into this device. */
export function myMidiControllers(devices: readonly LogicalDevice[], deviceId = getDeviceId()): LogicalDevice[] {
  return devices.filter((d) => d.capability === CAPABILITIES.midiController && d.executionTarget === deviceId)
}

/** The input a controller is set to here - by its stored id, else by the name stored next to it
 * (Android hands out new port ids after a replug). */
function resolveInput(access: MIDIAccess, logicalDeviceId: string, configs: readonly DeviceTransportConfig[]): MIDIInput | null {
  const config = configs.find((c) => c.deviceId === getDeviceId() && c.logicalDeviceId === logicalDeviceId)
  const id = config?.values.midiInputId
  if (!id) return null
  const byId = access.inputs.get(id)
  if (byId) return byId
  const name = config.values.midiInputIdName
  return name ? ([...access.inputs.values()].find((input) => input.name === name) ?? null) : null
}

/**
 * MIDI controllers as triggers (#547 step 2, docs/23 §7): listens on the inputs of the
 * controllers plugged into this tablet and runs their button rules - the same press/release logic
 * as pedal keys and widget buttons (triggerPress.ts), the same rights (runAction.ts). Mounted once
 * in PlaybackDrivers; re-attaches when a controller, its port or its rules change, and when a
 * port is plugged in again.
 */
export function useMidiControllers(): void {
  // The clock only at a press (#457) - not a re-render on every frame.
  const show = useShowModeOnDemand()
  const latest = useRef(show)
  latest.current = show
  const devices = useLogicalDevicesStore((state) => state.devices)
  const configs = useDeviceTransportConfigStore((state) => state.configs)
  const docs = useMidiControllerRulesStore((state) => state.docs)

  useEffect(() => {
    const controllers = myMidiControllers(devices)
    if (controllers.length === 0) return
    let cancelled = false
    let detach: (() => void) | null = null
    let access: MIDIAccess | null = null

    const rulesOf = (id: string): MidiControllerRulesDoc['rules'] => docs.find((d) => d.id === id)?.rules ?? []
    const attach = () => {
      detach?.()
      if (!access) return
      const attached: { input: MIDIInput; handler: (event: MIDIMessageEvent) => void }[] = []
      for (const controller of controllers) {
        const input = resolveInput(access, controller.id, configs)
        if (!input) continue
        const handler = (message: MIDIMessageEvent) => {
          const event = decodeMidiButton(message.data ? Array.from(message.data) : [])
          if (!event) return
          if (midiLearn.capture) {
            if (event.edge === 'press') midiLearn.capture(controller.id, event)
            return
          }
          const match = matchMidiRule(rulesOf(controller.id), event)
          if (!match) return
          const id = `midi:${controller.id}:${match.rule.id}`
          if (match.edge === 'press') void pressTrigger(id, match.rule.behavior, latest.current)
          else void releaseTrigger(id, match.rule.behavior, latest.current)
        }
        input.addEventListener('midimessage', handler)
        claimedMidiInputs.add(input.id)
        attached.push({ input, handler })
      }
      detach = () => {
        for (const { input, handler } of attached) {
          input.removeEventListener('midimessage', handler)
          claimedMidiInputs.delete(input.id)
        }
        detach = null
      }
    }

    void getMidiAccess().then((result) => {
      if (cancelled || !result) return
      access = result
      attach()
      access.addEventListener('statechange', attach)
    })
    return () => {
      cancelled = true
      access?.removeEventListener('statechange', attach)
      detach?.()
    }
  }, [devices, configs, docs])
}

/**
 * MIDI controllers plugged into a host (#964): the host reads the controller and pushes what it sends on the band's `midi-in` stream; the
 * device that drives the show runs the controller's rules - the same rules, press/release logic and rights as for a controller plugged into
 * this tablet (above). Only that device, and one learning a button, keeps the stream open - one connection, not one per tablet (as OSC in,
 * useOscInput.ts). Mounted once in PlaybackDrivers.
 */
export function useHostMidiControllers(): void {
  const show = useShowModeOnDemand()
  const latest = useRef(show)
  latest.current = show
  const world = useTargetWorld()
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const devices = useLogicalDevicesStore((state) => state.devices)
  const docs = useMidiControllerRulesStore((state) => state.docs)
  const drives = useShowStateStore((state) => drivesAutomation(state))
  const learning = useHostMidiLearning((state) => state.learning)
  const controllers = hostMidiControllers(devices, world)
  const ids = controllers.map((c) => c.id).join(',')
  const listen = controllers.length > 0 && (drives || learning)

  useEffect(() => {
    const base = getHostUrl()
    if (!listen || !base || !workspaceId || typeof EventSource === 'undefined') return
    const source = new EventSource(`${base}/workspaces/${encodeURIComponent(workspaceId)}/midi-in/stream`)
    source.onmessage = (message: MessageEvent<string>) => {
      let parsed
      try {
        const result = MidiInMessageSchema.safeParse(JSON.parse(message.data))
        if (!result.success) return
        parsed = result.data
      } catch {
        return
      }
      if (!ids.split(',').includes(parsed.device)) return
      const event = decodeMidiButton(parsed.data)
      if (!event) return
      if (midiLearn.capture) {
        if (event.edge === 'press') midiLearn.capture(parsed.device, event)
        return
      }
      if (!drivesAutomation(useShowStateStore.getState())) return
      const match = matchMidiRule(docs.find((d) => d.id === parsed.device)?.rules ?? [], event)
      if (!match) return
      const id = `midi:${parsed.device}:${match.rule.id}`
      if (match.edge === 'press') void pressTrigger(id, match.rule.behavior, latest.current)
      else void releaseTrigger(id, match.rule.behavior, latest.current)
    }
    return () => source.close()
  }, [listen, workspaceId, ids, docs])
}
