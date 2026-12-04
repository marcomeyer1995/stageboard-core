import { beforeEach, describe, expect, it } from 'vitest'
import { PROTOCOL_VERSION } from 'shared-types'
import { hostHasProtocol, useHostVersionStore } from './hostVersion'

beforeEach(() => useHostVersionStore.setState({ fit: 'ok', hostProtocol: undefined }))

describe('how this app fits its host (#889)', () => {
  it('is too old when the host serves only newer players', () => {
    useHostVersionStore.getState().observe({ protocol: PROTOCOL_VERSION + 2, minPlayerProtocol: PROTOCOL_VERSION + 1 })
    expect(useHostVersionStore.getState().fit).toBe('playerTooOld')
  })

  it('works with an older host, and knows what that host has', () => {
    useHostVersionStore.getState().observe({ protocol: PROTOCOL_VERSION, minPlayerProtocol: 1 })
    expect(useHostVersionStore.getState().fit).toBe('ok')
    expect(hostHasProtocol(PROTOCOL_VERSION)).toBe(true)
    expect(hostHasProtocol(PROTOCOL_VERSION + 1)).toBe(false)
  })

  it('takes a host built before the check as protocol 1', () => {
    useHostVersionStore.getState().observe({})
    expect(useHostVersionStore.getState().fit).toBe(PROTOCOL_VERSION > 1 ? 'hostOlder' : 'ok')
    expect(hostHasProtocol(1)).toBe(true)
  })
})
