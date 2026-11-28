import { describe, expect, it, vi } from 'vitest'
import type { MidiInMessage } from 'shared-types'
import type { NativeMidi } from './nativeMidi.js'

const docs = new Map<string, Record<string, unknown>>()
vi.mock('./database.js', () => ({
  allDocs: async (_c: unknown, _db: string, o: { startkey: string; endkey: string }) => [...docs.entries()].filter(([id]) => id >= o.startkey && id <= o.endkey).map(([, d]) => d),
  getDoc: async (_c: unknown, _db: string, id: string) => docs.get(id) ?? null,
}))
const { createHostMidiControllers } = await import('./hostMidiControllers.js')

const HOST = 'laptop'
const controller = (id: string, target: string) => docs.set(`logical-devices:${id}`, { _id: `logical-devices:${id}`, id, name: id, capability: 'midi-controller', pluginId: null, executionTarget: target })
const portOf = (owner: string, id: string, port: string) => docs.set(`device-transport-config:${owner}:${id}`, { id: `${owner}:${id}`, deviceId: owner, logicalDeviceId: id, transportId: 'usb-midi', values: { midiInputId: port, midiInputIdName: port } })

function machine(ports: string[]) {
  const listeners = new Map<string, (m: number[]) => void>()
  const midi: NativeMidi = {
    inputs: () => ports,
    outputs: () => [],
    send: () => false,
    sendAndWait: async () => undefined,
    listen: (port, on) => (ports.includes(port) ? (listeners.set(port, on), () => void listeners.delete(port)) : null),
  }
  return { midi, listeners, ports }
}
const log = { info: () => {}, error: () => {} }

describe('MIDI controllers plugged into the host push their messages to the band (#964)', () => {
  it('listens on the port set up for a controller that runs on this host, and pushes its channel messages - no clock, no SysEx', async () => {
    docs.clear()
    controller('pedal', HOST)
    portOf(HOST, 'pedal', 'FCB1010:FCB1010 MIDI 1 24:0')
    controller('other', 'some-tablet')
    portOf('some-tablet', 'other', 'Tablet port')
    const m = machine(['FCB1010:FCB1010 MIDI 1 24:0', 'Tablet port'])
    const pushed: MidiInMessage[] = []
    const relay = createHostMidiControllers({ database: {} as never, workspaceId: 'band', hostId: HOST, midi: m.midi, push: (_ws, msg) => (pushed.push(msg), 1), log, now: () => 42, intervalMs: 60_000 })
    await relay.sync()
    expect(relay.listening()).toEqual({ pedal: 'FCB1010:FCB1010 MIDI 1 24:0' })
    const send = m.listeners.get('FCB1010:FCB1010 MIDI 1 24:0')!
    send([0xb0, 64, 127])
    send([0xf8])
    send([0xf0, 1, 2, 3, 0xf7])
    send([0x90, 60, 100])
    expect(pushed).toEqual([{ device: 'pedal', data: [0xb0, 64, 127], at: 42 }, { device: 'pedal', data: [0x90, 60, 100], at: 42 }])
    relay.stop()
  })

  it('a controller of the legacy host word counts as this host\'s', async () => {
    docs.clear()
    controller('pedal', 'server')
    portOf('server', 'pedal', 'Pedal')
    const relay = createHostMidiControllers({ database: {} as never, workspaceId: 'band', hostId: HOST, midi: machine(['Pedal']).midi, push: () => 1, log, intervalMs: 60_000 })
    await relay.sync()
    expect(relay.listening()).toEqual({ pedal: 'Pedal' })
    relay.stop()
  })

  it('waits for an unplugged controller, stops when it is unplugged or moved to another port, and listens again', async () => {
    docs.clear()
    controller('pedal', HOST)
    portOf(HOST, 'pedal', 'Pedal')
    const m = machine([])
    const relay = createHostMidiControllers({ database: {} as never, workspaceId: 'band', hostId: HOST, midi: m.midi, push: () => 1, log, intervalMs: 60_000 })
    await relay.sync()
    expect(relay.listening()).toEqual({})
    m.ports.push('Pedal')
    await relay.sync()
    expect(relay.listening()).toEqual({ pedal: 'Pedal' })
    m.ports.splice(0)
    await relay.sync()
    expect(relay.listening()).toEqual({})
    expect(m.listeners.size).toBe(0)
    m.ports.push('Pedal', 'Pedal 2')
    portOf(HOST, 'pedal', 'Pedal 2')
    await relay.sync()
    expect(relay.listening()).toEqual({ pedal: 'Pedal 2' })
    relay.stop()
    expect(m.listeners.size).toBe(0)
  })
})
