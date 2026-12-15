import { describe, expect, it } from 'vitest'
import { announcementRecords, asksForDevices, DEVICE_TYPE, devicesInResponse, freshPeers, hostServiceRecords } from './nearby.js'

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

describe('hostServiceRecords', () => {
  const host = { instance: 'Laptop.x', port: 8443, fingerprint: 'ab' }
  it('answers a browse for hosts in the hotspot with the hotspot address', () => {
    const r = hostServiceRecords([{ name: '_stageboard._tcp.local', type: 'PTR' }], host, 'laptop.local', '192.168.137.1')
    expect(r?.answers[0]).toMatchObject({ type: 'PTR', data: 'Laptop x._stageboard._tcp.local' })
    expect(r?.additionals.map((a) => a.data)).toEqual([{ port: 8443, target: 'laptop.local' }, ['v=1', 'fp=ab'], '192.168.137.1'])
  })
  it('stays quiet for other questions', () => {
    expect(hostServiceRecords([{ name: '_sbdevice._tcp.local', type: 'PTR' }], host, 't.local', '1.2.3.4')).toBeNull()
  })
})

describe('freshPeers', () => {
  it('keeps who was heard lately and forgets the rest', () => {
    const peers = new Map([['10.42.0.2', 1000], ['10.42.0.3', 50_000]])
    expect(freshPeers(peers, 80_000, 75_000)).toEqual(['10.42.0.3'])
    expect([...peers.keys()]).toEqual(['10.42.0.3'])
  })
})
