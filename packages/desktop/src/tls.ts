import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generate } from 'selfsigned'

/**
 * The desktop host's own TLS certificate (#780): made once on the first start, kept in the app's data folder. Players pin its fingerprint
 * when they pair (docs/25 §6), so it lives long - a new certificate would mean pairing every device again.
 */

const VALID_YEARS = 20

export interface HostCertificate {
  certFile: string
  keyFile: string
  cert: string
}

export async function ensureCertificate(dir: string, now: Date = new Date()): Promise<HostCertificate> {
  const certFile = join(dir, 'host-cert.pem')
  const keyFile = join(dir, 'host-key.pem')
  if (existsSync(certFile) && existsSync(keyFile)) return { certFile, keyFile, cert: await readFile(certFile, 'utf8') }
  await mkdir(dir, { recursive: true })
  const notAfterDate = new Date(now)
  notAfterDate.setFullYear(now.getFullYear() + VALID_YEARS)
  const made = await generate([{ name: 'commonName', value: 'StageBoard Host' }], {
    notBeforeDate: now,
    notAfterDate,
    keyType: 'ec',
    curve: 'P-256',
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 2, value: 'stageboard.local' },
          { type: 7, ip: '127.0.0.1' },
        ],
      },
    ],
  })
  await writeFile(keyFile, made.private, { mode: 0o600 })
  await writeFile(certFile, made.cert)
  return { certFile, keyFile, cert: made.cert }
}

/** Whether a certificate the window was shown is this host's own - the only one the window accepts without a trusted chain. */
export function isOwnCertificate(shownPem: string, ownPem: string): boolean {
  try {
    return new X509Certificate(shownPem).fingerprint256 === new X509Certificate(ownPem).fingerprint256
  } catch {
    return false
  }
}
