import { describe, expect, it } from 'vitest'
import type { DeviceAnnouncement } from 'shared-types'

import { blockedDevices, nearbyDevices, type HeardDevice } from './devicesNearbyList'

const TAG = 'aaaaaaaaaaaa'
const heard = (a: Partial<DeviceAnnouncement> & { id: string }): HeardDevice => ({
  announcement: { name: a.id, version: 1, capabilities: ['host'], role: null, roleBand: null, bands: [], ...a },
  address: '192.168.1.9',
  service: `svc-${a.id}`,
  heardAt: 0,
})
const base = { ownId: 'me', bandTag: TAG, bandDevices: new Map<string, string>(), signedIn: {}, now: 100_000 }

describe('nearbyDevices (#1131)', () => {
  it('leaves this device out, puts the band first, and keeps strangers apart', () => {
    const list = nearbyDevices({ ...base, heard: [heard({ id: 'me', bands: [TAG] }), heard({ id: 'zed' }), heard({ id: 'fire', bands: [TAG] })] })
    expect(list.map((d) => [d.id, d.inBand])).toEqual([
      ['fire', true],
      ['zed', false],
    ])
  })

  it("names a band device the band's way, and shows a role only for this band", () => {
    const list = nearbyDevices({
      ...base,
      bandDevices: new Map([['fire', 'Fire Tablet']]),
      heard: [heard({ id: 'fire', name: 'x', role: 'host', roleBand: TAG }), heard({ id: 'other', bands: [TAG], role: 'host', roleBand: 'bbbbbbbbbbbb' })],
    })
    expect(list.find((d) => d.id === 'fire')).toMatchObject({ name: 'Fire Tablet', inBand: true, role: 'host' })
    expect(list.find((d) => d.id === 'other')?.role).toBeNull()
  })

  it("adds the band devices the host knows, even unheard - not those it last saw long ago", () => {
    const list = nearbyDevices({ ...base, heard: [], signedIn: { phone: { lastSeenAt: 95_000 }, old: { lastSeenAt: 1_000 } }, bandDevices: new Map([['phone', 'Phone']]) })
    expect(list).toEqual([expect.objectContaining({ id: 'phone', name: 'Phone', heard: false, signedIn: true, inBand: true })])
  })
})

describe('blockedDevices - a hint only on evidence', () => {
  const unheardPhone = nearbyDevices({ ...base, heard: [], signedIn: { phone: { lastSeenAt: 99_000 } } })
  it('a native band device signed in but unheard, after listening a while', () => {
    expect(blockedDevices({ listeningSince: 50_000, now: 100_000, nearby: unheardPhone, native: new Set(['phone']) }).map((d) => d.id)).toEqual(['phone'])
  })
  it('nothing while just started, for a browser tab, or where nobody else is', () => {
    expect(blockedDevices({ listeningSince: 95_000, now: 100_000, nearby: unheardPhone, native: new Set(['phone']) })).toEqual([])
    expect(blockedDevices({ listeningSince: 50_000, now: 100_000, nearby: unheardPhone, native: new Set() })).toEqual([])
    expect(blockedDevices({ listeningSince: null, now: 100_000, nearby: unheardPhone, native: new Set(['phone']) })).toEqual([])
    expect(blockedDevices({ listeningSince: 50_000, now: 100_000, nearby: [], native: new Set() })).toEqual([])
  })
})
