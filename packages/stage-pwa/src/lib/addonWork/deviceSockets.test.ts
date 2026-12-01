import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { useAddonDeviceSockets, deviceSocketOf, addonSocketTranslator } = await import('./deviceSockets')
const { getDeviceId } = await import('../deviceId')
const { useLogicalDevicesStore } = await import('../../store/useLogicalDevicesStore')
const { useDeviceTransportConfigStore } = await import('../../store/useDeviceTransportConfigStore')
const { usePluginsStore } = await import('../../store/usePluginsStore')

/** A WebSocket stand-in: opened by hand, records what is sent. */
class FakeSocket extends EventTarget {
  static made: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  constructor(readonly url: string) {
    super()
    FakeSocket.made.push(this)
  }
  send(text: string) {
    this.sent.push(text)
  }
  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
  open() {
    this.readyState = 1
    this.dispatchEvent(new Event('open'))
  }
  receive(data: string) {
    this.dispatchEvent(Object.assign(new Event('message'), { data }))
  }
}
const createSocket = (url: string) => new FakeSocket(url) as unknown as WebSocket
const flush = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
const ui24r = { id: 'soundcraft-ui24r', name: 'Ui24R', version: '1.0.0', runtime: 'device' as const, capabilities: ['ui24r-control'], transports: [], hardwareIds: [], enabled: true, installedAt: 0 }

beforeEach(() => {
  FakeSocket.made = []
  vi.stubGlobal('WebSocket', { OPEN: 1, CLOSED: 3 })
  usePluginsStore.setState({ installed: [ui24r] })
  useLogicalDevicesStore.setState({ devices: [{ id: 'desk', name: 'Ui24R', capability: 'ui24r-control', pluginId: 'soundcraft-ui24r', executionTarget: getDeviceId() }] })
  useDeviceTransportConfigStore.setState({ configs: [{ id: 'c', deviceId: getDeviceId(), logicalDeviceId: 'desk', transportId: 'network-ws', values: { host: '10.0.0.5', port: '80' } }] })
})

describe('useAddonDeviceSockets: a network desk routed to this tablet (manifest wsDevice)', () => {
  it('connects to the address the band set up, tells the add-on, hands it every frame and ticks it - each call with the connection granted', async () => {
    const call = vi.fn(async (_addon: string, _method: string, _body: unknown, options?: { socket?: { send: (t: string) => boolean } }) => (options?.socket?.send('echo'), { ok: true as const, body: { status: 'ok' } }))
    const methods = async () => ({ call, canRun: async () => true, onState: () => undefined })
    const { unmount } = renderHook(() => useAddonDeviceSockets(methods, createSocket))
    expect(FakeSocket.made.map((s) => s.url)).toEqual(['ws://10.0.0.5:80/'])
    const socket = FakeSocket.made[0]!
    expect(deviceSocketOf('desk')).toBeNull()
    act(() => socket.open())
    await flush()
    expect(call).toHaveBeenCalledWith('soundcraft-ui24r', 'connected', { device: 'desk' }, expect.objectContaining({ socket: expect.anything() }))
    expect(deviceSocketOf('desk')).not.toBeNull()
    act(() => socket.receive('3:::SETD^i.0.mix^0.5'))
    act(() => socket.receive('2::'))
    await flush(40)
    expect(call).toHaveBeenCalledWith('soundcraft-ui24r', 'wsIn', { device: 'desk', frames: ['3:::SETD^i.0.mix^0.5', '2::'] }, expect.anything())
    await flush(1050)
    expect(call).toHaveBeenCalledWith('soundcraft-ui24r', 'tick', { device: 'desk' }, expect.anything())
    // What the add-on sent through its grant went into this connection.
    expect(socket.sent.length).toBeGreaterThan(0)
    unmount()
    expect(deviceSocketOf('desk')).toBeNull()
  })

  it('a cue for the desk goes through its open connection - and says "not connected" without one', async () => {
    const call = vi.fn(async () => ({ ok: true as const, body: { status: 'ok' } }))
    const methods = async () => ({ call, canRun: async () => true, onState: () => undefined })
    const translator = addonSocketTranslator('ui24r-control', 'soundcraft-ui24r', 'Ui24R', methods)
    expect((await translator({ type: 'mixer.setLevel', payload: { channel: 1, mix: 'main', db: 0 }, logicalDeviceId: 'desk' })).status).toBe('error')
    expect(call).not.toHaveBeenCalled()
    renderHook(() => useAddonDeviceSockets(methods, createSocket))
    act(() => FakeSocket.made[0]!.open())
    await flush()
    expect(await translator({ type: 'mixer.setLevel', payload: { channel: 1, mix: 'main', db: 0 }, logicalDeviceId: 'desk' })).toEqual({ status: 'ok' })
    expect(call).toHaveBeenLastCalledWith('soundcraft-ui24r', 'event', { type: 'mixer.setLevel', payload: { channel: 1, mix: 'main', db: 0 }, device: 'desk' }, expect.objectContaining({ socket: expect.anything() }))
  })

  it('nobody connects for a desk routed elsewhere, or with its add-on switched off', async () => {
    const methods = async () => ({ call: vi.fn(), canRun: async () => true, onState: () => undefined })
    useLogicalDevicesStore.setState({ devices: [{ id: 'desk', name: 'Ui24R', capability: 'ui24r-control', pluginId: 'soundcraft-ui24r', executionTarget: 'the-host' }] })
    renderHook(() => useAddonDeviceSockets(methods, createSocket))
    usePluginsStore.setState({ installed: [{ ...ui24r, enabled: false }] })
    useLogicalDevicesStore.setState({ devices: [{ id: 'desk', name: 'Ui24R', capability: 'ui24r-control', pluginId: 'soundcraft-ui24r', executionTarget: getDeviceId() }] })
    await flush()
    expect(FakeSocket.made).toEqual([])
  })
})
