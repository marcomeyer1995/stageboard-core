import { describe, expect, it } from 'vitest'
import type { DeviceInfoEntry } from 'shared-types'
import { deviceStatus, shownHostname } from './deviceStatus'

const info = (extra: Partial<DeviceInfoEntry> = {}): DeviceInfoEntry => ({
  ip: '192.168.178.179',
  os: 'Android',
  environment: 'native',
  syncStatus: 'idle',
  lastSeenAt: 1,
  networkReachable: true,
  hostname: null,
  ...extra,
})

describe('a device card at a glance (#869)', () => {
  it('is blocked, has no data, is closed or unreachable before anything else is judged', () => {
    expect(deviceStatus({ revoked: true, info: info(), appOpen: true })).toEqual({ tone: 'danger', key: 'blocked' })
    expect(deviceStatus({ revoked: false, info: undefined, appOpen: false }).key).toBe('noData')
    expect(deviceStatus({ revoked: false, info: info(), appOpen: false })).toEqual({ tone: 'off', key: 'appClosed' })
    expect(deviceStatus({ revoked: false, info: info({ networkReachable: false }), appOpen: false })).toEqual({ tone: 'off', key: 'unreachable' })
  })

  it('a locked screen is not "App hängt": the stalls of a hidden page say nothing (the Fire in the night test)', () => {
    const vitals = { level: 'warning' as const, issues: ['stalls' as const], uptimeMin: 300, memAvailMb: null, audioClockPct: null, stallsPerMin: 4 }
    expect(deviceStatus({ revoked: false, info: info({ vitals, foreground: false }), appOpen: true })).toEqual({ tone: 'ok', key: 'background' })
    expect(deviceStatus({ revoked: false, info: info({ vitals }), appOpen: true })).toEqual({ tone: 'warn', key: 'vitals' })
  })

  it('bad sound outranks a hidden page; sync comes last; otherwise all fine', () => {
    const audioOutput = { path: 'native' as const, delayMs: 100, missingMs: 120, jumps: 0, leadMinMs: 80, estimated: false, fellBack: false }
    expect(deviceStatus({ revoked: false, info: info({ audioOutput, foreground: false }), appOpen: true }).key).toBe('sound')
    expect(deviceStatus({ revoked: false, info: info({ syncStatus: 'error' }), appOpen: true }).key).toBe('syncError')
    expect(deviceStatus({ revoked: false, info: info({ syncStatus: 'offline' }), appOpen: true }).tone).toBe('warn')
    expect(deviceStatus({ revoked: false, info: info(), appOpen: true })).toEqual({ tone: 'ok', key: 'fine' })
  })
})

describe('the host name beside an IP', () => {
  it('is left out when it only spells the address (a Fritz!Box)', () => {
    expect(shownHostname('192.168.178.179', '192-168-178-179-fritz-box-fritz-box-fritz-box-fritz-box.fritz.box')).toBeNull()
    expect(shownHostname('192.168.178.179', null)).toBeNull()
    expect(shownHostname('192.168.1.10', 'ipad.local')).toBe('ipad.local')
  })
})
