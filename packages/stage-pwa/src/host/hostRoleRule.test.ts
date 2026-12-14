import { describe, expect, it } from 'vitest'
import type { BandHostEntry } from 'shared-types'
import { hostRoleAction } from './hostRoleRule'

const listed: BandHostEntry[] = [{ hostId: 'tab', url: 'https://10.0.0.2:8443', priority: 2 }]
const base = { deviceId: 'tab', hosts: listed, mayHost: true, pairedToSelf: false, running: false }

describe('hostRoleAction (#1132)', () => {
  it('starts when the map names this device, stops when it no longer does', () => {
    expect(hostRoleAction(base)).toBe('start')
    expect(hostRoleAction({ ...base, running: true })).toBe('keep')
    expect(hostRoleAction({ ...base, hosts: [], running: true })).toBe('stop')
    expect(hostRoleAction({ ...base, hosts: undefined })).toBe('keep')
  })

  it('keeps the host of a band it founded and hosts itself', () => {
    expect(hostRoleAction({ ...base, hosts: [], pairedToSelf: true, running: true })).toBe('keep')
    expect(hostRoleAction({ ...base, hosts: [], pairedToSelf: true })).toBe('start')
  })

  it('never hosts while its owner switched "may become host" off', () => {
    expect(hostRoleAction({ ...base, mayHost: false })).toBe('keep')
    expect(hostRoleAction({ ...base, mayHost: false, running: true })).toBe('stop')
    expect(hostRoleAction({ ...base, mayHost: false, pairedToSelf: true, running: true })).toBe('stop')
  })
})
