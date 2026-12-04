import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ensureCertificate, isOwnCertificate } from './tls.js'

describe('the desktop host\'s own certificate (#780)', () => {
  it('is made once and then kept - players pinned it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sb-tls-'))
    const first = await ensureCertificate(dir)
    const again = await ensureCertificate(dir)
    expect(again.cert).toBe(first.cert)
    expect(await readFile(first.keyFile, 'utf8')).toContain('PRIVATE KEY')
    const x509 = new X509Certificate(first.cert)
    expect(x509.checkIP('127.0.0.1')).toBe('127.0.0.1')
    expect(new Date(x509.validTo).getFullYear()).toBeGreaterThanOrEqual(new Date().getFullYear() + 19)
  })

  it('accepts only itself in the window', async () => {
    const own = await ensureCertificate(await mkdtemp(join(tmpdir(), 'sb-tls-')))
    const other = await ensureCertificate(await mkdtemp(join(tmpdir(), 'sb-tls-')))
    expect(isOwnCertificate(own.cert, own.cert)).toBe(true)
    expect(isOwnCertificate(other.cert, own.cert)).toBe(false)
    expect(isOwnCertificate('garbage', own.cert)).toBe(false)
  })
})
