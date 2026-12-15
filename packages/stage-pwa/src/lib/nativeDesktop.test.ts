import { afterEach, describe, expect, it, vi } from 'vitest'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { followDesktopHost, isDesktopApp, isNativeApp, pairsWithHost, pairWithOwnDesktopHost, reportHostToDesktop, trustHostFor, type DesktopBridge } from './native'

function withBridge(ownHost: { host: string; fingerprint: string } | null) {
  const pins: Record<string, string> = {}
  const listeners: ((status: { running: boolean; url: string | null }) => void)[] = []
  const bridge: DesktopBridge = {
    hostTrust: {
      pin: vi.fn(async ({ host, fingerprint }) => void (pins[host] = fingerprint)),
      pinned: vi.fn(async ({ host }) => ({ fingerprint: pins[host] ?? null })),
      fingerprintOf: vi.fn(async () => ({ fingerprint: 'AB12' })),
    },
    discover: vi.fn(async () => ({ servers: [] })),
    network: {
      status: vi.fn(),
      scan: vi.fn(),
      join: vi.fn(),
      startHotspot: vi.fn(),
      stopHotspot: vi.fn(),
      openWifiPanel: vi.fn(),
    },
    nearby: { announce: vi.fn(async () => undefined), stopAnnouncing: vi.fn(async () => undefined), watch: vi.fn(async () => undefined), onDevice: () => () => undefined, onLost: () => () => undefined },
    ownHost: vi.fn(async () => ownHost),
    hostChanged: vi.fn(async () => undefined),
    thisHost: {
      status: vi.fn(async () => ({ running: ownHost !== null, url: null })),
      set: vi.fn(async (on: boolean) => ({ running: on, url: null, error: null })),
      identity: vi.fn(async () => ({ port: 8443, fingerprint: 'cafe', address: '192.168.1.9' })),
      onChange: (listener) => {
        listeners.push(listener)
        return () => void listeners.splice(listeners.indexOf(listener), 1)
      },
    },
  }
  ;(window as unknown as { stageboardDesktop?: DesktopBridge }).stageboardDesktop = bridge
  const switched = (running: boolean) => listeners.forEach((l) => l({ running, url: null }))
  return { bridge, pins, switched }
}

afterEach(() => {
  delete (window as unknown as { stageboardDesktop?: DesktopBridge }).stageboardDesktop
  useHostUrlStore.getState().setUrl(null)
})

describe('the desktop app pairs with a host like the Android app (#780)', () => {
  it('is a browser without the bridge, the desktop app with it', () => {
    expect(isDesktopApp()).toBe(false)
    expect(pairsWithHost()).toBe(false)
    withBridge(null)
    expect(isDesktopApp()).toBe(true)
    expect(pairsWithHost()).toBe(true)
    expect(isNativeApp()).toBe(false)
  })

  it('pairs with its own host when this computer is the host and nothing is paired yet', async () => {
    const { pins } = withBridge({ host: '127.0.0.1:8443', fingerprint: 'cafe' })
    expect(await pairWithOwnDesktopHost()).toBe(true)
    expect(useHostUrlStore.getState().url).toBe('https://127.0.0.1:8443')
    expect(pins['127.0.0.1:8443']).toBe('cafe')
  })

  it('leaves a paired host alone, and does nothing while this computer is no host', async () => {
    withBridge({ host: '127.0.0.1:8443', fingerprint: 'cafe' })
    useHostUrlStore.getState().setUrl('https://192.168.1.5')
    expect(await pairWithOwnDesktopHost()).toBe(false)
    expect(useHostUrlStore.getState().url).toBe('https://192.168.1.5')
    useHostUrlStore.getState().setUrl(null)
    withBridge(null)
    expect(await pairWithOwnDesktopHost()).toBe(false)
  })

  it('asks before trusting a new host, through the bridge', async () => {
    const { pins } = withBridge(null)
    const confirm = vi.fn(async () => true)
    expect(await trustHostFor('https://192.168.1.5:8443/x', confirm)).toBe('trusted')
    expect(confirm).toHaveBeenCalledOnce()
    expect(pins['192.168.1.5:8443']).toBe('ab12')
  })

  it('tells the shell the paired host, and each change - its updates come from there', () => {
    const { bridge } = withBridge(null)
    useHostUrlStore.getState().setUrl('https://192.168.1.5')
    const stop = reportHostToDesktop()
    useHostUrlStore.getState().setUrl('https://192.168.1.6:8443')
    useHostUrlStore.getState().setUrl(null)
    stop()
    useHostUrlStore.getState().setUrl('https://192.168.1.7')
    expect(vi.mocked(bridge.hostChanged).mock.calls.map((c) => c[0])).toEqual(['https://192.168.1.5', 'https://192.168.1.6:8443', null])
  })

  it('pairs with its own host once it runs, and stays paired when the role stops it (#1132)', async () => {
    const { switched } = withBridge({ host: '127.0.0.1:8443', fingerprint: 'cafe' })
    const stop = followDesktopHost()
    switched(true)
    await vi.waitFor(() => expect(useHostUrlStore.getState().url).toBe('https://127.0.0.1:8443'))
    switched(false)
    expect(useHostUrlStore.getState().url).toBe('https://127.0.0.1:8443')
    stop()
  })

  it('keeps a host of another device when its own host switches off', () => {
    const { switched } = withBridge(null)
    useHostUrlStore.getState().setUrl('https://192.168.178.158')
    const stop = followDesktopHost()
    switched(false)
    expect(useHostUrlStore.getState().url).toBe('https://192.168.178.158')
    stop()
  })
})
