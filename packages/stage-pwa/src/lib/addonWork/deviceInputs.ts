import { useEffect } from 'react'
import { DeviceStateEventSchema, checkStateValue, type LogicalDevice } from 'shared-types'
import { knownAddons, useAddonRegistry } from '../addonUi/addonRegistry'
import { addonStateFields, type Addon } from '../addonUi/builtinAddons'
import { getHostTime } from '../clockSync'
import { getDeviceId } from '../deviceId'
import { getHostUrl } from '../hostUrl'
import { midiOutputFor } from '../mapMidi'
import { getMidiAccess } from '../webMidiOutput'
import { sendAndWaitForReply } from './midiReply'
import { useDeviceStateStore } from '../../store/useDeviceStateStore'
import { useDeviceTransportConfigStore } from '../../store/useDeviceTransportConfigStore'
import { useLogicalDevicesStore } from '../../store/useLogicalDevicesStore'
import { usePluginsStore } from '../../store/usePluginsStore'
import { useWorkspaceStore } from '../../store/useWorkspaceStore'
import type { LocalAddonMethods } from './localMethods'

/**
 * A value an add-on running on this device published (`notify` topic `state`, docs/36 §5a) - a desk plugged into this tablet: checked against the add-on's
 * fields like the host checks it, shown here at once, and sent to the host, which shares it with every device of the band. Without a host it stays here.
 */
export function publishAddonState(addonId: string, body: unknown): boolean {
  const addon = knownAddons().find((candidate) => candidate.id === addonId)
  const said = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  const parsed = DeviceStateEventSchema.safeParse({ device: said.device, key: said.key, value: said.value, at: Math.round(getHostTime()) })
  if (!addon || !parsed.success) return false
  const field = addonStateFields(addon)(parsed.data.key)
  if (!field || !checkStateValue(field, parsed.data.value).ok) return false
  const before = useDeviceStateStore.getState().values[parsed.data.device]?.[parsed.data.key]
  useDeviceStateStore.getState().apply(parsed.data)
  if (before === parsed.data.value) return true
  const workspaceId = useWorkspaceStore.getState().activeWorkspaceId
  const workspace = useWorkspaceStore.getState().workspaces.find((w) => w.id === workspaceId)
  const base = getHostUrl()
  if (base && workspace?.username && workspace.password) {
    void fetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/device-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`${workspace.username}:${workspace.password}`)}` },
      body: JSON.stringify({ addonId, device: parsed.data.device, key: parsed.data.key, value: parsed.data.value }),
    }).catch(() => {})
  }
  return true
}

/** The add-on of a logical device that listens to its device (`midiIn` in its manifest), or null. */
export function listeningAddonOf(device: Pick<LogicalDevice, 'capability'>, addons: readonly Addon[]): Addon | null {
  return addons.find((addon) => addon.midiDevice && addon.capabilities.includes(device.capability) && Object.prototype.hasOwnProperty.call(addon.contributes.methods, 'midiIn')) ?? null
}

/** The input of the device an output belongs to: the same name, or one contained in the other (the systems name the two directions slightly differently). */
function inputOf(access: MIDIAccess, output: MIDIOutput): MIDIInput | null {
  const name = (output.name ?? '').toLowerCase()
  if (name === '') return null
  const inputs = [...access.inputs.values()]
  const named = (input: MIDIInput) => (input.name ?? '').toLowerCase()
  return inputs.find((input) => named(input) === name) ?? inputs.find((input) => named(input) !== '' && (named(input).includes(name) || name.includes(named(input)))) ?? null
}

/** How long incoming bytes are gathered into one `midiIn` call - a desk's NRPN comes as four messages, a full state as hundreds. */
const GATHER_MS = 10

/**
 * Listens to the MIDI devices plugged into this device whose add-on listens (`midiIn`, docs/36 §5a): what the device sends - a change on the desk, the
 * answer to a Get - goes to its add-on, which publishes the state it carries. When the port appears the add-on is told (`connected`) and may ask the
 * device for its whole state. Only the device the stage map (or its setup) routes it to listens: one device publishes a desk, never two.
 */
export function useAddonDeviceInputs(methods: () => Promise<LocalAddonMethods>): void {
  const devices = useLogicalDevicesStore((state) => state.devices)
  const configs = useDeviceTransportConfigStore((state) => state.configs)
  const addons = useAddonRegistry((state) => state.addons)
  const installed = usePluginsStore((state) => state.installed)

  useEffect(() => {
    const me = getDeviceId()
    // Only an add-on the band has installed and switched on listens.
    const enabled = addons.filter((addon) => installed.some((plugin) => plugin.id === addon.id && plugin.enabled))
    const mine = devices.flatMap((device) => {
      const addon = device.executionTarget === me ? listeningAddonOf(device, enabled) : null
      return addon ? [{ device, addon }] : []
    })
    if (mine.length === 0) return
    let stopped = false
    let access: MIDIAccess | null = null
    const attached = new Map<string, { input: MIDIInput; handler: (event: MIDIMessageEvent) => void }>()

    const attach = async () => {
      for (const { device, addon } of mine) {
        if (stopped || attached.has(device.id)) continue
        const config = configs.find((c) => c.deviceId === me && c.logicalDeviceId === device.id)
        const output = await midiOutputFor(device.id, config?.values.midiOutputId)
        const input = output && access ? inputOf(access, output) : null
        if (!output || !input || stopped || attached.has(device.id)) continue
        const channelValue = Number(config?.values.midiChannel)
        const midiChannel = Number.isInteger(channelValue) && channelValue >= 1 && channelValue <= 16 ? channelValue : 1
        let gathered: number[] = []
        let timer: ReturnType<typeof setTimeout> | null = null
        const flush = () => {
          timer = null
          const data = gathered
          gathered = []
          void methods().then((m) => m.call(addon.id, 'midiIn', { device: device.id, data, midiChannel }))
        }
        const handler = (event: MIDIMessageEvent) => {
          if (!event.data) return
          gathered.push(...event.data)
          timer ??= setTimeout(flush, GATHER_MS)
        }
        input.addEventListener('midimessage', handler)
        attached.set(device.id, { input, handler })
        // The port is there: the add-on may ask the device for its state now.
        void methods().then((m) =>
          m.call(addon.id, 'connected', { device: device.id, midiChannel }, { midi: { send: (bytes) => output.send(bytes), sendAndWait: (bytes, prefix, timeoutMs) => sendAndWaitForReply(output, bytes, prefix, timeoutMs) } }),
        )
      }
    }
    const onPortChange = (event: Event) => {
      const port = (event as MIDIConnectionEvent).port
      // A port gone: its listener goes, so it is attached (and asked again) when it is back.
      if (port?.state === 'disconnected') for (const [id, entry] of attached) if (entry.input.id === port.id) attached.delete(id)
      void attach()
    }
    // The shared access (the MIDI controllers use it too): null without WebMIDI or permission - then nothing listens.
    void getMidiAccess().then((granted) => {
      if (stopped || !granted) return
      access = granted
      access.addEventListener('statechange', onPortChange)
      void attach()
    })
    return () => {
      stopped = true
      access?.removeEventListener('statechange', onPortChange)
      for (const { input, handler } of attached.values()) input.removeEventListener('midimessage', handler)
    }
  }, [devices, configs, addons, installed, methods])
}
