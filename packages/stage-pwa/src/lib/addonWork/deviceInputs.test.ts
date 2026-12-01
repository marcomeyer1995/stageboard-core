import { beforeEach, describe, expect, it, vi } from 'vitest'

// The stores this module reads construct a PouchDB at module load - unavailable under happy-dom.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

// The shared WebMIDI access and the desk's output port, stood in for: one input named like the output.
const access = vi.hoisted(() => Object.assign(new EventTarget(), { inputs: new Map<string, unknown>() }))
vi.mock('../webMidiOutput', () => ({ getMidiAccess: async () => access }))
vi.mock('../mapMidi', () => ({ midiOutputFor: async () => ({ name: 'CQ-18T', send: vi.fn() }) }))

const { listeningAddonOf, publishAddonState } = await import('./deviceInputs')
const { BUILTIN_ADDONS } = await import('../addonUi/builtinAddons')
const { useDeviceStateStore } = await import('../../store/useDeviceStateStore')
const { useHostUrlStore } = await import('../../store/useHostUrlStore')
const { useWorkspaceStore } = await import('../../store/useWorkspaceStore')

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  useDeviceStateStore.setState({ values: {} })
  useHostUrlStore.setState({ url: 'https://host.test' })
  useWorkspaceStore.setState({ activeWorkspaceId: 'band', workspaces: [{ id: 'band', name: 'Band', username: 'u', password: 'p' } as never] })
})

describe('a desk plugged into this device publishes its state (docs/36 §5a)', () => {
  it('a value of a field the add-on has - here a `mixer` field the CQ-18T implements - is shown here at once and sent to the host', () => {
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'level.4.2', value: -6 })).toBe(true)
    expect(useDeviceStateStore.getState().values).toEqual({ desk: { 'level.4.2': -6 } })
    expect(fetchMock).toHaveBeenCalledWith('https://host.test/workspaces/band/device-state', expect.objectContaining({ method: 'POST', body: JSON.stringify({ addonId: 'cq18t-mixer', device: 'desk', key: 'level.4.2', value: -6 }) }))
    // The same value again: nothing new for the band.
    publishAddonState('cq18t-mixer', { device: 'desk', key: 'level.4.2', value: -6 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refuses what no field of that add-on allows - and an add-on this device does not know', () => {
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'scene', value: 'a' })).toBe(false)
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'mute.3', value: 'yes' })).toBe(false)
    expect(publishAddonState('kemper-profiler', { device: 'amp', key: 'level.1.main', value: 0 })).toBe(false)
    expect(publishAddonState('nope', { device: 'x', key: 'k', value: 1 })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useDeviceStateStore.getState().values).toEqual({})
  })

  it('only an add-on that listens (`midiIn`) gets a device\'s input', () => {
    expect(listeningAddonOf({ capability: 'cq18t-control' }, BUILTIN_ADDONS)?.id).toBe('cq18t-mixer')
    expect(listeningAddonOf({ capability: 'kemper-control' }, BUILTIN_ADDONS)).toBeNull()
  })
})

describe('useAddonDeviceInputs: a desk plugged into this tablet is listened to (docs/36 §5a)', () => {
  it('asks for the state when the port is there, hands what the desk sends to its add-on - only for a device on this tablet whose add-on is on', async () => {
    const { renderHook, act } = await import('@testing-library/react')
    const { useAddonDeviceInputs } = await import('./deviceInputs')
    const { getDeviceId } = await import('../deviceId')
    const { useLogicalDevicesStore } = await import('../../store/useLogicalDevicesStore')
    const { usePluginsStore } = await import('../../store/usePluginsStore')
    const input = Object.assign(new EventTarget(), { id: 'in-1', name: 'CQ-18T' })
    access.inputs = new Map([['in-1', input]])
    const call = vi.fn(async () => ({ ok: true as const, body: { status: 'ok' } }))
    const methods = async () => ({ call, canRun: async () => true, onState: () => undefined })
    const cq = { id: 'cq18t-mixer', name: 'CQ', version: '1.0.0', runtime: 'device' as const, capabilities: ['cq18t-control'], transports: [], hardwareIds: [], enabled: true, installedAt: 0 }
    usePluginsStore.setState({ installed: [cq] })
    useLogicalDevicesStore.setState({ devices: [{ id: 'desk', name: 'CQ', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: getDeviceId() }, { id: 'elsewhere', name: 'CQ 2', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: 'another-tablet' }] })
    const { unmount } = renderHook(() => useAddonDeviceInputs(methods))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(call).toHaveBeenCalledWith('cq18t-mixer', 'connected', { device: 'desk', midiChannel: 1 }, expect.objectContaining({ midi: expect.anything() }))
    expect(call).not.toHaveBeenCalledWith('cq18t-mixer', 'connected', expect.objectContaining({ device: 'elsewhere' }), expect.anything())
    act(() => void input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array([0xb0, 99, 0x40]) })))
    act(() => void input.dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array([0xb0, 98, 0x04]) })))
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(call).toHaveBeenCalledWith('cq18t-mixer', 'midiIn', { device: 'desk', data: [0xb0, 99, 0x40, 0xb0, 98, 0x04], midiChannel: 1 })
    unmount()
    // The add-on switched off: nobody listens.
    call.mockClear()
    usePluginsStore.setState({ installed: [{ ...cq, enabled: false }] })
    renderHook(() => useAddonDeviceInputs(methods))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(call).not.toHaveBeenCalled()
  })
})
