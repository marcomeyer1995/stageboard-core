import { afterEach, describe, expect, it, vi } from 'vitest'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { isDesktopApp, isNativeApp, pairsWithHost, pairWithOwnDesktopHost, trustHostFor, type DesktopBridge } from './native'

function withBridge(ownHost: { host: string; fingerprint: string } | null) {
  const pins: Record<string, string> = {}
  const bridge: DesktopBridge = {
    hostTrust: {
      pin: vi.fn(async ({ host, fingerprint }) => void (pins[host] = fingerprint)),
      pinned: vi.fn(async ({ host }) => ({ fingerprint: pins[host] ?? null })),
      fingerprintOf: vi.fn(async () => ({ fingerprint: 'AB12' })),
    },
    discover: vi.fn(async () => ({ servers: [] })),
    ownHost: vi.fn(async () => ownHost),
  }
  ;(window as unknown as { stageboardDesktop?: DesktopBridge }).stageboardDesktop = bridge
  return { bridge, pins }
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
})
