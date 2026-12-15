import { describe, expect, it, vi } from 'vitest'
import type { DesktopBridge, DesktopHostStatus } from '../lib/native'
import { getDeviceId } from '../lib/deviceId'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useMayHostStore } from '../store/useMayHostStore'

vi.mock('../store/useBandSettingsStore', async () => {
  const { create } = await import('zustand')
  return { useBandSettingsStore: create(() => ({ settings: { id: 'band' } })) }
})

const { desktopHostCandidate, followDesktopHostRole, useDesktopHostStore } = await import('./desktopHost')

function bridge() {
  const listeners: ((status: DesktopHostStatus) => void)[] = []
  const set = vi.fn(async (on: boolean) => {
    const status = { running: on, url: on ? 'https://192.168.1.9:8443' : null }
    listeners.forEach((l) => l(status))
    return { ...status, error: null }
  })
  const thisHost: DesktopBridge['thisHost'] = {
    status: vi.fn(async () => ({ running: false, url: null })),
    set,
    identity: vi.fn(async () => ({ port: 8443, fingerprint: 'CAFE', address: '192.168.1.9' })),
    onChange: (listener) => {
      listeners.push(listener)
      return () => undefined
    },
  }
  ;(window as unknown as { stageboardDesktop: Partial<DesktopBridge> }).stageboardDesktop = { thisHost }
  return { set, stopped: () => listeners.forEach((l) => l({ running: false, url: null })) }
}

describe('the desktop host follows the band role (#1132)', () => {
  it('starts under the device id when the stage map names the computer, stops when its owner says no, comes back after a crash', async () => {
    const { set, stopped } = bridge()
    useMayHostStore.setState({ mayHost: true })
    useBandSettingsStore.setState({ settings: { id: 'band' } })
    followDesktopHostRole()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(set).not.toHaveBeenCalled()

    useBandSettingsStore.setState({ settings: { id: 'band', hosts: [{ hostId: getDeviceId(), url: 'https://192.168.1.9:8443', priority: 1 }] } })
    await vi.waitFor(() => expect(set).toHaveBeenLastCalledWith(true, getDeviceId()))
    await vi.waitFor(() => expect(useDesktopHostStore.getState().running).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 20))

    // The host process ended by itself: the role starts it again.
    set.mockClear()
    stopped()
    await vi.waitFor(() => expect(set).toHaveBeenLastCalledWith(true, getDeviceId()))

    useMayHostStore.setState({ mayHost: false })
    await vi.waitFor(() => expect(set).toHaveBeenLastCalledWith(false, getDeviceId()))
    await vi.waitFor(() => expect(useDesktopHostStore.getState().running).toBe(false))
  })

  it('offers the computer to the stage map only while it may become host', async () => {
    bridge()
    useMayHostStore.setState({ mayHost: true })
    expect(await desktopHostCandidate()).toEqual({ hostId: getDeviceId(), url: 'https://192.168.1.9:8443', certFingerprint: 'cafe' })
    useMayHostStore.setState({ mayHost: false })
    expect(await desktopHostCandidate()).toBeNull()
  })
})
