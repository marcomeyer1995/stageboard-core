import { describe, expect, it, vi } from 'vitest'
import type { NativeMidi } from './nativeMidi.js'
import type { AddonInfo } from './addons/addonMethods.js'

const docs = new Map<string, Record<string, unknown>>()
vi.mock('./database.js', () => ({
  allDocs: async (_c: unknown, _db: string, o: { startkey: string; endkey: string }) => [...docs.entries()].filter(([id]) => id >= o.startkey && id <= o.endkey).map(([, d]) => d),
  getDoc: async (_c: unknown, _db: string, id: string) => docs.get(id) ?? null,
}))
const { createHostDeviceInputs } = await import('./hostDeviceInputs.js')

const HOST = 'laptop'
const PORT = 'CQ-18T:CQ-18T MIDI 1 28:0'
const device = (id: string, capability: string, target: string) => docs.set(`logical-devices:${id}`, { _id: `logical-devices:${id}`, id, name: id, capability, pluginId: null, executionTarget: target })
const portOf = (id: string, port: string) => docs.set(`device-transport-config:${HOST}:${id}`, { id: `${HOST}:${id}`, deviceId: HOST, logicalDeviceId: id, transportId: 'usb-midi', values: { midiOutputId: port, midiChannel: '2' } })

const info = (id: string, capability: string): AddonInfo => ({ id, name: id, capabilities: [capability], implements: [], legalRisk: false, lookup: null, asyncJobType: null, helpers: [], midiDevice: true, wsDevice: false, events: true })
const addons = [info('cq18t-mixer', 'cq18t-control'), info('kemper-profiler', 'kemper-control')]
const contributes = (id: string) => ({ methods: id === 'cq18t-mixer' ? { midiIn: {}, connected: {}, event: {} } : { event: {} } }) as never

describe('a desk plugged into the host: what it sends reaches its add-on (docs/36 §5a)', () => {
  it('listens on the input of the device\'s output, gathers the bytes into `midiIn`, and asks for the state once the port is there', async () => {
    vi.useFakeTimers()
    docs.clear()
    device('desk', 'cq18t-control', HOST)
    portOf('desk', PORT)
    device('amp', 'kemper-control', HOST)
    portOf('amp', 'Kemper:Kemper MIDI 1 30:0')
    const listeners = new Map<string, (m: number[]) => void>()
    const midi: NativeMidi = { inputs: () => [PORT, 'Kemper:Kemper MIDI 1 30:0'], outputs: () => [], send: () => false, sendAndWait: async () => undefined, listen: (port, on) => (listeners.set(port, on), () => void listeners.delete(port)) }
    const call = vi.fn(async () => ({ ok: true as const, body: { status: 'ok' } }))
    const inputs = createHostDeviceInputs({ database: {} as never, workspaceId: 'band', hostId: HOST, midi, methods: { call, contributes }, addons: () => addons, log: { info: () => {}, error: () => {} }, intervalMs: 60_000 })
    await vi.runOnlyPendingTimersAsync()
    await inputs.sync()
    // Only the desk's add-on listens - the Kemper's does not.
    expect(inputs.listening()).toEqual({ desk: PORT })
    expect(call).toHaveBeenCalledWith('cq18t-mixer', 'connected', { device: 'desk', midiChannel: 2 }, { grants: [`midi-out:${PORT}`] })
    listeners.get(PORT)!([0xb1, 99, 0x40])
    listeners.get(PORT)!([0xb1, 98, 0x04])
    await vi.advanceTimersByTimeAsync(20)
    expect(call).toHaveBeenCalledWith('cq18t-mixer', 'midiIn', { device: 'desk', data: [0xb1, 99, 0x40, 0xb1, 98, 0x04], midiChannel: 2 })
    // Stopped (the band's hardware deactivated): every listener goes.
    inputs.stop()
    expect(listeners.size).toBe(0)
    vi.useRealTimers()
  })
})
