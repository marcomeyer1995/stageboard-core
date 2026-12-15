import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetworkStatus } from './network'

const native = vi.hoisted(() => ({
  status: { transport: 'wifi', internet: false, wifiOn: true, permitted: true, locationOn: true, canJoin: true } as NetworkStatus,
  join: vi.fn(async () => undefined),
  joinEthernet: vi.fn(async () => undefined),
  leave: vi.fn(async () => undefined),
  listeners: {} as Record<string, () => void>,
}))
vi.mock('./network', () => ({
  Network: {
    status: async () => native.status,
    join: native.join,
    joinEthernet: native.joinEthernet,
    leave: native.leave,
    addListener: async (event: string, listener: () => void) => {
      native.listeners[event] = listener
      return { remove: async () => undefined }
    },
  },
}))
vi.mock('./native', () => ({ isNativeApp: () => true }))

const { followNetworkStay, leaveStay, stayOnWifi, useNetworkStayStore } = await import('./networkStay')

describe('networkStay', () => {
  beforeEach(() => {
    native.status = { transport: 'wifi', internet: false, wifiOn: true, permitted: true, locationOn: true, canJoin: true }
  })

  it('shows what the Android side kept and follows it: gone, back', async () => {
    native.status = { ...native.status, staying: 'wifi', staySsid: 'StageBoard-AB12', stayBound: true }
    followNetworkStay()
    await vi.waitFor(() => expect(useNetworkStayStore.getState()).toEqual({ choice: { kind: 'wifi', ssid: 'StageBoard-AB12' }, bound: true }))
    native.listeners.joinedLost?.()
    expect(useNetworkStayStore.getState().bound).toBe(false)
    native.listeners.joinedBack?.()
    expect(useNetworkStayStore.getState().bound).toBe(true)
  })

  it('joining and leaving read the state back', async () => {
    native.join.mockImplementationOnce(async () => {
      native.status = { ...native.status, staying: 'wifi', staySsid: 'Venue', stayBound: true }
    })
    await stayOnWifi('Venue', 'secret123')
    expect(native.join).toHaveBeenCalledWith({ ssid: 'Venue', password: 'secret123' })
    expect(useNetworkStayStore.getState().choice).toEqual({ kind: 'wifi', ssid: 'Venue' })
    native.leave.mockImplementationOnce(async () => {
      native.status = { ...native.status, staying: null, staySsid: null, stayBound: false }
    })
    await leaveStay()
    expect(useNetworkStayStore.getState()).toEqual({ choice: null, bound: null })
  })
})
