import { describe, expect, it } from 'vitest'
import { parseWifiQr, wifiQrText } from './network'

describe('wifiQrText (#1133)', () => {
  it('writes the Wi-Fi QR format phone cameras join from', () => {
    expect(wifiQrText({ ssid: 'AndroidShare_1234', password: 'abcd1234' })).toBe('WIFI:T:WPA;S:AndroidShare_1234;P:abcd1234;;')
  })

  it('escapes the characters the format reserves', () => {
    expect(wifiQrText({ ssid: 'Band;1', password: 'a:b,c"d\\e' })).toBe('WIFI:T:WPA;S:Band\\;1;P:a\\:b\\,c\\"d\\\\e;;')
  })
})

describe('parseWifiQr (#1087)', () => {
  it('reads back what wifiQrText writes, escapes included', () => {
    const hotspot = { ssid: 'Band;Net:1', password: 'p\\a"s,s' }
    expect(parseWifiQr(wifiQrText(hotspot))).toEqual(hotspot)
  })

  it('takes the fields in any order and an open network', () => {
    expect(parseWifiQr('WIFI:S:Venue;T:nopass;;')).toEqual({ ssid: 'Venue', password: '' })
    expect(parseWifiQr('WIFI:P:secret12;S:AndroidShare_1;T:WPA;H:false;;')).toEqual({ ssid: 'AndroidShare_1', password: 'secret12' })
  })

  it('ignores anything else', () => {
    expect(parseWifiQr('https://stageboard.local/join?b=1')).toBeNull()
    expect(parseWifiQr('WIFI:T:WPA;;')).toBeNull()
  })
})

