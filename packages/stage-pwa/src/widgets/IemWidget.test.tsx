import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { BUILTIN_MODELS, equipmentFrom, type PluginInstallation, type StageLink } from 'shared-types'

const triggerShowControl = vi.hoisted(() => vi.fn(async () => ({ status: 'ok' })))
vi.mock('../lib/showControlClient', () => ({ triggerShowControl }))
const triggerDeviceControl = vi.hoisted(() => vi.fn(async () => ({ status: 'ok' })))
vi.mock('../lib/deviceControlClient', () => ({ triggerDeviceControl }))
// clientTranslator.ts transitively constructs a PouchDB at module load - unavailable under happy-dom.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
    changes() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { usePluginsStore } = await import('../store/usePluginsStore')
const { useLogicalDevicesStore } = await import('../store/useLogicalDevicesStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { useShowStateStore } = await import('../store/useShowStateStore')
const { useStageMapStore } = await import('../store/useStageMapStore')
const { useDeviceStateStore } = await import('../store/useDeviceStateStore')
const { IemWidget, IemConfigPanel } = await import('./IemWidget')

const model = (id: string) => BUILTIN_MODELS.find((m) => m.id === id)!
const cable = (id: string, from: [string, string, number?], to: [string, string, number?]): StageLink => ({
  id,
  from: { equipmentId: from[0], portId: from[1], ...(from[2] ? { channel: from[2] } : {}) },
  to: { equipmentId: to[0], portId: to[1], ...(to[2] ? { channel: to[2] } : {}) },
  signals: ['audio'],
})

const cq18t: PluginInstallation = {
  id: 'cq18t-mixer',
  name: 'Allen & Heath CQ-18T',
  version: '1.0.0',
  runtime: 'device',
  capabilities: ['cq18t-control'],
  transports: [],
  hardwareIds: [],
  enabled: true,
  installedAt: 0,
}

/** The desk's Aux 2 reaches whoever is signed in on this device; vocals on input 1, a guitar on input 4. */
function seedMap(deviceId: string) {
  const equipment = [
    equipmentFrom(model('mixer'), 'desk', 'CQ-18T'),
    equipmentFrom(model('iem-sender'), 'tx', 'Sender'),
    equipmentFrom(model('iem-receiver'), 'rx', 'Beltpack'),
    equipmentFrom(model('person'), 'me', 'Angemeldet', { listener: { kind: 'signed-in', deviceId } }),
    equipmentFrom(model('microphone'), 'mic', 'Gesang'),
    equipmentFrom(model('instrument'), 'guitar', 'Gitarre'),
  ]
  const links = [cable('a', ['desk', 'aux', 2], ['tx', 'in', 1]), cable('b', ['tx', 'out'], ['rx', 'in']), cable('c', ['rx', 'phones'], ['me', 'ears']), cable('d', ['mic', 'out'], ['desk', 'in', 1]), cable('e', ['guitar', 'out'], ['desk', 'in', 4])]
  useStageMapStore.setState({ equipment, setups: [{ id: 'standard', name: 'Standard', positions: Object.fromEntries(equipment.map((e) => [e.id, { x: 0, y: 0 }])), links, routing: {} }], active: undefined, loaded: true })
}

beforeEach(() => {
  vi.clearAllMocks()
  useWorkspaceStore.setState({ activeWorkspaceId: 'ws-1' })
  usePluginsStore.setState({ installed: [cq18t], health: { plugins: {} } })
  // Stored, not only shown: a change of the map routes the devices again from what is stored.
  const desk = { id: 'desk-device', name: 'CQ-18T', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: null }
  useLogicalDevicesStore.setState({ devices: [desk], stored: [desk] })
  useStageMapStore.setState({ equipment: [], setups: [], active: undefined, loaded: true })
  useDeviceStateStore.setState({ values: {} })
})

describe('IemWidget - my monitor mix', () => {
  it('without a way from a desk to me on the map it says so and shows no fader', () => {
    render(<IemWidget config={{}} />)
    expect(screen.getByText(/Kein Monitor-Mix im Bühnenplan/)).toBeInTheDocument()
    expect(screen.queryByRole('slider')).toBeNull()
  })

  it('shows the inputs of my mix by their sources\' names; a fader sends mixer.setLevel to the desk that implements `mixer`', async () => {
    seedMap(useShowStateStore.getState().deviceId)
    render(<IemWidget config={{}} />)
    expect(screen.getByText('Aux 2 · CQ-18T')).toBeInTheDocument()
    const faders = screen.getAllByRole('slider')
    expect(faders.map((f) => f.getAttribute('aria-label'))).toEqual(['Gesang', 'Gitarre'])
    fireEvent.change(faders[1]!, { target: { value: '-6' } })
    // No tablet chosen for the desk: it goes to the CQ-18T's plug-in on the host, naming the device.
    await vi.waitFor(() =>
      expect(triggerShowControl).toHaveBeenCalledWith('cq18t-mixer', { type: 'mixer.setLevel', payload: { channel: 4, mix: 2, db: -6 }, logicalDeviceId: 'desk-device' }),
    )
    expect(screen.getByText('-6 dB')).toBeInTheDocument()
  })

  it('channels hidden in the ⋯ menu are left out', () => {
    seedMap(useShowStateStore.getState().deviceId)
    const onChange = vi.fn()
    render(<IemConfigPanel config={{}} onChange={onChange} />)
    fireEvent.click(screen.getByRole('checkbox', { name: /Gesang/ }))
    expect(onChange).toHaveBeenCalledWith({ hiddenChannels: [1] })
  })

  it('shows the desk\'s own state: a change on the desk moves the fader; while a hand holds it, the hand wins', async () => {
    seedMap(useShowStateStore.getState().deviceId)
    render(<IemWidget config={{}} />)
    expect(screen.getAllByText('–')).toHaveLength(2)
    // The desk says: Gitarre (input 4) on Aux 2 at -12 dB, Gesang off.
    act(() => useDeviceStateStore.setState({ values: { 'desk-device': { 'level.4.2': -12, 'level.1.2': -200, 'level.4.main': 3 } } }))
    const guitar = screen.getByRole('slider', { name: 'Gitarre' }) as HTMLInputElement
    expect(guitar.value).toBe('-12')
    expect(screen.getByText('-12 dB')).toBeInTheDocument()
    expect(screen.getByText('−∞')).toBeInTheDocument()
    // A hand on the fader: it shows the hand, even when the desk says something else meanwhile.
    fireEvent.change(guitar, { target: { value: '-3' } })
    act(() => useDeviceStateStore.setState({ values: { 'desk-device': { 'level.4.2': -20 } } }))
    expect(guitar.value).toBe('-3')
    // Let go: the desk's value again.
    vi.useFakeTimers()
    fireEvent.pointerUp(guitar)
    act(() => void vi.advanceTimersByTime(1000))
    vi.useRealTimers()
    expect(guitar.value).toBe('-20')
  })

  it('two desks: the widget drives the one whose MIDI cable on the map reaches the desk of my mix, not just the first', async () => {
    seedMap(useShowStateStore.getState().deviceId)
    // The host drives desk B over USB; the map's desk of my mix is "desk" (CQ-18T) - so desk B is the one wired to it.
    const map = useStageMapStore.getState()
    const host = equipmentFrom(model('host-computer'), 'host', 'Laptop')
    const setup = map.setups[0]!
    useStageMapStore.setState({
      equipment: [...map.equipment, host],
      setups: [{ ...setup, positions: { ...setup.positions, host: { x: 0, y: 0 } }, links: [...setup.links, { id: 'midi', from: { equipmentId: 'host', portId: 'usb' }, to: { equipmentId: 'desk', portId: 'usb' }, signals: ['midi'] }], routing: { host: [{ from: { kind: 'virtual', virtualPortId: 'desk-b' }, to: { kind: 'port', portId: 'usb' } }] } }],
    })
    const other = { id: 'desk-a', name: 'Anderes Pult', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: null }
    const mineDesk = { id: 'desk-b', name: 'CQ-18T', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: null }
    useLogicalDevicesStore.setState({ devices: [other, mineDesk], stored: [other, mineDesk] })
    render(<IemWidget config={{}} />)
    fireEvent.change(screen.getAllByRole('slider')[0]!, { target: { value: '-3' } })
    await vi.waitFor(() => expect(triggerShowControl).toHaveBeenCalledWith('cq18t-mixer', expect.objectContaining({ logicalDeviceId: 'desk-b' })))
  })
})
