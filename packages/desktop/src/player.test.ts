import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fileFor } from './bundledApp.js'
import { hostsFromAnswers } from './discovery.js'
import { fingerprintOfPem, hostnameOf, PinStore } from './pins.js'
import { ensureCertificate } from './tls.js'

const temp = () => mkdtemp(join(tmpdir(), 'sb-player-'))

describe('pinned hosts (#780)', () => {
  it('trusts a host only with the pinned certificate, for any port of its address, and keeps the pins', async () => {
    const dir = await temp()
    const a = await ensureCertificate(await temp())
    const b = await ensureCertificate(await temp())
    const pins = await PinStore.open(dir)
    expect(pins.trusts('192.168.1.5', a.cert)).toBe(false)
    await pins.pin('192.168.1.5:8443', fingerprintOfPem(a.cert).toUpperCase())
    expect(pins.trusts('192.168.1.5', a.cert)).toBe(true)
    expect(pins.trusts('192.168.1.5', b.cert)).toBe(false)
    expect(pins.trusts('192.168.1.6', a.cert)).toBe(false)
    expect((await PinStore.open(dir)).pinned('192.168.1.5:8443')).toBe(fingerprintOfPem(a.cert))
  })

  it('names the address of host, host:port and [v6]:port', () => {
    expect(hostnameOf('10.0.0.2')).toBe('10.0.0.2')
    expect(hostnameOf('10.0.0.2:8443')).toBe('10.0.0.2')
    expect(hostnameOf('[fe80::1]:8443')).toBe('fe80::1')
  })
})

describe('hosts on the network (#780)', () => {
  it('reads instance, port, address and fingerprint from the answers', () => {
    const instance = 'Laptop._stageboard._tcp.local'
    expect(
      hostsFromAnswers([
        { name: '_stageboard._tcp.local', type: 'PTR', data: instance },
        { name: instance, type: 'SRV', data: { port: 443, target: 'stageboard.local' } },
        { name: instance, type: 'TXT', data: [Buffer.from('v=1'), Buffer.from('fp=abc')] },
        { name: 'stageboard.local', type: 'A', data: '192.168.1.5' },
        { name: '_stageboard._tcp.local', type: 'PTR', data: 'Half._stageboard._tcp.local' },
      ]),
    ).toEqual([{ name: 'Laptop', address: '192.168.1.5', port: 443, fingerprint: 'abc' }])
  })
})

describe('the bundled app (#780)', () => {
  it('serves its files and index.html for anything else - never a file outside', async () => {
    const root = await temp()
    await mkdir(join(root, 'assets'))
    await writeFile(join(root, 'index.html'), 'x')
    await writeFile(join(root, 'assets', 'a.js'), 'x')
    expect(fileFor(root, '/assets/a.js')).toBe(join(root, 'assets', 'a.js'))
    expect(fileFor(root, '/library/song/1')).toBe(join(root, 'index.html'))
    expect(fileFor(root, '/../../etc/passwd')).toBe(join(root, 'index.html'))
    expect(fileFor(root, '/%2e%2e/%2e%2e/etc/passwd')).toBe(join(root, 'index.html'))
  })
})
