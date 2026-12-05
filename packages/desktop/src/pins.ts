import { X509Certificate } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The hosts this desktop app trusts (#780) - one certificate fingerprint per host address, as the Android shell keeps them
 * (HostTrustPlugin.java). The window talks only to a host whose certificate is pinned here (or one with a public certificate).
 */

/** The fingerprint form the app and the hosts use: SHA-256, lowercase hex, no colons. */
export function fingerprintOfPem(pem: string): string {
  return new X509Certificate(pem).fingerprint256.replace(/:/g, '').toLowerCase()
}

/** `address` or `address:port` → the address alone. */
export function hostnameOf(host: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(host)
  if (bracketed) return bracketed[1]!
  return host.replace(/:\d+$/, '')
}

export class PinStore {
  private pins: Record<string, string> = {}
  private constructor(private readonly file: string) {}

  static async open(dir: string): Promise<PinStore> {
    const store = new PinStore(join(dir, 'pinned-hosts.json'))
    if (existsSync(store.file)) {
      try {
        const saved: unknown = JSON.parse(await readFile(store.file, 'utf8'))
        if (saved && typeof saved === 'object') for (const [host, fp] of Object.entries(saved)) if (typeof fp === 'string') store.pins[host] = fp
      } catch {
        // An unreadable file trusts nobody - the person pairs again.
      }
    }
    return store
  }

  pinned(host: string): string | null {
    return this.pins[host] ?? null
  }

  async pin(host: string, fingerprint: string): Promise<void> {
    this.pins[host] = fingerprint.toLowerCase()
    await writeFile(this.file, JSON.stringify(this.pins, null, 2) + '\n')
  }

  /** Whether a certificate a host at this address presents is one pinned for it. Chromium names only the address, not the port, so a pin for any
   * port of that address counts. */
  trusts(hostname: string, pem: string): boolean {
    let fingerprint: string
    try {
      fingerprint = fingerprintOfPem(pem)
    } catch {
      return false
    }
    return Object.entries(this.pins).some(([host, fp]) => hostnameOf(host) === hostname && fp === fingerprint)
  }
}
