import { describe, expect, it } from 'vitest'
import { wifiQrText } from './network'

describe('wifiQrText (#1133)', () => {
  it('writes the Wi-Fi QR format phone cameras join from', () => {
    expect(wifiQrText({ ssid: 'AndroidShare_1234', password: 'abcd1234' })).toBe('WIFI:T:WPA;S:AndroidShare_1234;P:abcd1234;;')
  })

  it('escapes the characters the format reserves', () => {
    expect(wifiQrText({ ssid: 'Band;1', password: 'a:b,c"d\\e' })).toBe('WIFI:T:WPA;S:Band\\;1;P:a\\:b\\,c\\"d\\\\e;;')
  })
})
