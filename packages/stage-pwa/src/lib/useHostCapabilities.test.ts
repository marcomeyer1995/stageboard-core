import { describe, expect, it } from 'vitest'
import type { HostCapabilities } from 'shared-types'
import { hostLacks, runsInTabletHost } from './useHostCapabilities'

const caps: HostCapabilities = {
  kind: 'android',
  platform: 'android',
  arch: 'arm64',
  database: 'builtin',
  jobs: [{ id: 'osc-in', available: false, needs: 'a network port' }],
  plugins: [
    { id: 'osc', available: false, needs: 'an Android version of it (not built yet)' },
    { id: 'youtube-download', available: true, needs: null },
  ],
}

describe('what the host lacks for an add-on (#769)', () => {
  it('says what a host add-on lacks on this host', () => {
    expect(hostLacks({ id: 'osc', runtime: 'host' }, caps)).toMatch(/not built yet/)
    expect(hostLacks({ id: 'youtube-download', runtime: 'both' }, caps)).toBeNull()
  })

  it('asks about the host job for a platform feature with work on the host (OSC input)', () => {
    expect(hostLacks({ id: 'osc-input', runtime: 'host' }, caps)).toBe('a network port')
  })

  it('knows what a tablet host runs in the app itself - no heartbeat to wait for', () => {
    expect(runsInTabletHost({ id: 'youtube-download', runtime: 'both' }, caps)).toBe(true)
    expect(runsInTabletHost({ id: 'osc', runtime: 'host' }, caps)).toBe(false)
    expect(runsInTabletHost({ id: 'youtube-download', runtime: 'both' }, { ...caps, kind: 'desktop' })).toBe(false)
  })

  it('says nothing for a device add-on, an add-on the host does not list, or without an answer', () => {
    expect(hostLacks({ id: 'osc', runtime: 'device' }, caps)).toBeNull()
    expect(hostLacks({ id: 'other', runtime: 'host' }, caps)).toBeNull()
    expect(hostLacks({ id: 'osc', runtime: 'host' }, null)).toBeNull()
    expect(hostLacks({ id: 'osc', runtime: 'host' }, 'loading')).toBeNull()
  })
})
