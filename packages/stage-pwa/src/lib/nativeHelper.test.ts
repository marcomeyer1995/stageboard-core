import { describe, expect, it } from 'vitest'
import { helperApkUrl, helperState, type HelperInfo } from './nativeHelper'

const trusted = 'a'.repeat(64)
const android = { package: 'de.stageboard.helper.youtube', certSha256: [trusted], minVersionCode: 3, apk: 'helper.apk' }
const found = (cert: string, versionCode: number): HelperInfo => ({ package: android.package, certSha256: cert, apiVersion: 1, versionCode })

describe('an add-on helper on this device (#764)', () => {
  it('is ok only when present, signed with a trusted certificate and new enough', () => {
    expect(helperState(android, found(trusted, 3), true)).toBe('ok')
    expect(helperState(android, null, true)).toBe('missing')
    expect(helperState(android, found('b'.repeat(64), 3), true)).toBe('untrusted')
    expect(helperState(android, found(trusted, 2), true)).toBe('tooOld')
  })

  it('does not matter without an Android helper or outside the Android app', () => {
    expect(helperState(undefined, null, true)).toBe('none')
    expect(helperState(android, null, false)).toBe('none')
  })

  it('comes from the host copy of the add-on release, never from elsewhere', () => {
    const plugin = { id: 'youtube-download', version: '1.2.0', helpers: { android } }
    expect(helperApkUrl('https://192.168.178.158/', plugin)).toBe('https://192.168.178.158/addons/youtube-download/1.2.0/helper.apk')
    expect(helperApkUrl(undefined, plugin)).toBeNull()
    expect(helperApkUrl('https://h', { ...plugin, helpers: { android: { ...android, apk: undefined } } })).toBeNull()
  })
})
