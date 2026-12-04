import { describe, expect, it } from 'vitest'
import { versionFit } from './protocolVersion.js'

describe('versions between host and players (#889)', () => {
  it('a player older than the host still serves fits; one below its minimum must update', () => {
    expect(versionFit(2, { protocol: 3, minPlayerProtocol: 2 })).toBe('ok')
    expect(versionFit(1, { protocol: 3, minPlayerProtocol: 2 })).toBe('playerTooOld')
  })

  it('a player newer than the host works with what the host has', () => {
    expect(versionFit(3, { protocol: 2, minPlayerProtocol: 1 })).toBe('hostOlder')
  })

  it('a host that says nothing is protocol 1 and serves everyone', () => {
    expect(versionFit(1, {})).toBe('ok')
    expect(versionFit(2, {})).toBe('hostOlder')
  })
})
