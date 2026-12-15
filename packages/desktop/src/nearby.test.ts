import { describe, expect, it } from 'vitest'
import { announcementRecords, asksForDevices, DEVICE_TYPE, devicesInResponse } from './nearby.js'

describe('announcementRecords', () => {
  it('announces the instance with the host port from the TXT, else port 9', () => {
    const host = announcementRecords({ name: 'Laptop abc123', txt: { id: 'abc', hp: '8443', fp: 'ff' } }, 'laptop.local', '192.168.1.5')
    expect(host.answers).toEqual([{ name: DEVICE_TYPE, type: 'PTR', ttl: 120, data: `Laptop abc123.${DEVICE_TYPE}` }])
    expect(host.additionals[0]).toMatchObject({ type: 'SRV', flush: true, data: { port: 8443, target: 'laptop.local' } })
    expect(host.additionals[1]).toMatchObject({ type: 'TXT', data: ['id=abc', 'hp=8443', 'fp=ff'] })
    expect(host.additionals[2]).toMatchObject({ type: 'A', name: 'laptop.local', data: '192.168.1.5' })
    const player = announcementRecords({ name: 'a.b', txt: { id: 'x' } }, 't.local', '10.0.0.2', 0)
    expect(player.additionals[0]).toMatchObject({ name: `a b.${DEVICE_TYPE}`, ttl: 0, flush: false, data: { port: 9 } })
  })
})

describe('asksForDevices', () => {
  it('answers a browse and a question for its own instance only', () => {
    expect(asksForDevices([{ name: '_SBDEVICE._tcp.local', type: 'PTR' }], null)).toBe(true)
    expect(asksForDevices([{ name: '_stageboard._tcp.local', type: 'PTR' }], null)).toBe(false)
    expect(asksForDevices([{ name: `me.${DEVICE_TYPE}`, type: 'TXT' }], `me.${DEVICE_TYPE}`)).toBe(true)
  })
})

describe('devicesInResponse', () => {
  const instance = `Fire 1a2b3c.${DEVICE_TYPE}`
  it('reads TXT and address, falls back to the sender', () => {
    const records = [
      { name: DEVICE_TYPE, type: 'PTR', ttl: 120, data: instance },
      { name: instance, type: 'SRV', ttl: 120, data: { port: 9, target: 'fire.local' } },
      { name: instance, type: 'TXT', ttl: 120, data: [Buffer.from('id=1a2b3c'), Buffer.from('r=host')] },
      { name: 'fire.local', type: 'A', ttl: 120, data: '192.168.1.20' },
    ]
    expect(devicesInResponse(records, '192.168.1.99')).toEqual({ heard: [{ service: instance, address: '192.168.1.20', txt: { id: '1a2b3c', r: 'host' } }], gone: [] })
    expect(devicesInResponse(records.slice(0, 3), '192.168.1.99').heard[0]?.address).toBe('192.168.1.99')
  })
  it('skips instances without a TXT and reports goodbyes', () => {
    expect(devicesInResponse([{ name: DEVICE_TYPE, type: 'PTR', ttl: 120, data: instance }], '1.2.3.4').heard).toEqual([])
    const bye = devicesInResponse([{ name: DEVICE_TYPE, type: 'PTR', ttl: 0, data: instance }, { name: instance, type: 'TXT', ttl: 0, data: ['id=x'] }], '1.2.3.4')
    expect(bye).toEqual({ heard: [], gone: [instance] })
  })
  it('ignores other services', () => {
    expect(devicesInResponse([{ name: 'x._stageboard._tcp.local', type: 'TXT', ttl: 120, data: ['v=1'] }], '1.2.3.4').heard).toEqual([])
  })
})
