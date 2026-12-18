import { describe, expect, it } from 'vitest'
import type { BandNetwork } from 'shared-types'
import { bandNetworkDraft, bandNetworkState } from './bandNetwork'
import type { NetworkStatus } from './network'

const net: BandNetwork = { ssid: 'DIRECT-SB-StageBoard-TAJC', password: 'ctgv66wdew8y', kind: 'hotspot' }
const status = (over: Partial<NetworkStatus>): NetworkStatus => ({
  transport: 'wifi',
  internet: true,
  wifiOn: true,
  permitted: true,
  locationOn: true,
  canJoin: true,
  ssid: 'Meyer Eero',
  ...over,
})
const host = { reachable: true, isThisDevice: false }

describe('bandNetworkState (#1183)', () => {
  it('none without a band network, unknown where the Wi-Fi is not known', () => {
    expect(bandNetworkState(undefined, status({}), host)).toBe('none')
    expect(bandNetworkState(net, null, host)).toBe('unknown')
  })

  it('makesIt when this device opened the band hotspot', () => {
    expect(bandNetworkState(net, status({ hotspot: { ssid: net.ssid, password: net.password } }), host)).toBe('makesIt')
  })

  it('outside in another Wi-Fi - also when the host answers from there', () => {
    expect(bandNetworkState(net, status({}), host)).toBe('outside')
  })

  it('in it by the system Wi-Fi or by the app staying on it (Android, #1087)', () => {
    expect(bandNetworkState(net, status({ ssid: net.ssid }), host)).toBe('inHostOk')
    expect(bandNetworkState(net, status({ joined: net.ssid }), host)).toBe('inHostOk')
    expect(bandNetworkState(net, status({ staySsid: net.ssid, stayBound: true }), host)).toBe('inHostOk')
    expect(bandNetworkState(net, status({ staySsid: net.ssid, stayBound: false }), host)).toBe('outside')
  })

  it('inHostMissing when the host does not answer - unless this device is the host', () => {
    expect(bandNetworkState(net, status({ ssid: net.ssid }), { reachable: false, isThisDevice: false })).toBe('inHostMissing')
    expect(bandNetworkState(net, status({ ssid: net.ssid }), { reachable: null, isThisDevice: true })).toBe('inHostOk')
  })
})

describe('bandNetworkDraft', () => {
  it('starts from the band network, else the open hotspot, else the Wi-Fi this device is in', () => {
    expect(bandNetworkDraft(net, status({}))).toBe(net)
    expect(bandNetworkDraft(undefined, status({ hotspot: { ssid: 'DIRECT-SB-X', password: 'p'.repeat(12) } }))).toEqual({ ssid: 'DIRECT-SB-X', password: 'p'.repeat(12), kind: 'hotspot' })
    expect(bandNetworkDraft(undefined, status({}))).toEqual({ ssid: 'Meyer Eero', password: '', kind: 'router' })
    expect(bandNetworkDraft(undefined, null)).toEqual({ ssid: '', password: '', kind: 'router' })
  })
})
