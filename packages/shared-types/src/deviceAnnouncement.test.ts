import { describe, expect, it } from 'vitest'
import { announcementFromTxt, announcementTxt, bandTag, type DeviceAnnouncement } from './deviceAnnouncement.js'

const fire: DeviceAnnouncement = { id: 'dev-1', name: 'Fire', version: 817, capabilities: ['host', 'midi'], role: 'backup', roleBand: 'abcdef012345', bands: ['abcdef012345', '0123456789ab'], hostPort: 8443, fingerprint: 'ab'.repeat(32) }

describe('device announcement (#1131)', () => {
  it('survives the TXT record', () => {
    expect(announcementFromTxt(announcementTxt(fire))).toEqual(fire)
    const idle = { ...fire, role: null, roleBand: null, capabilities: [], bands: [], hostPort: null, fingerprint: null }
    expect(announcementFromTxt(announcementTxt(idle))).toEqual(idle)
  })

  it('ignores what is not one, and keeps capability words it does not know', () => {
    expect(announcementFromTxt({ v: '1' })).toBeNull()
    expect(announcementFromTxt({ id: 'x' })).toBeNull()
    expect(announcementFromTxt({ v: '1', id: 'x', c: 'host,hologram', r: 'host' })).toMatchObject({ capabilities: ['host', 'hologram'], role: null })
  })

  it('names no band: a tag that is the same on every device and says nothing of the id', async () => {
    const tag = await bandTag('665e69d9-c603-4c44-8f8f-2a034d3656ea')
    expect(tag).toMatch(/^[0-9a-f]{12}$/)
    expect(await bandTag('665e69d9-c603-4c44-8f8f-2a034d3656ea')).toBe(tag)
    expect(await bandTag('another')).not.toBe(tag)
    expect(announcementTxt(fire).n).toBe('Fire')
  })
})
