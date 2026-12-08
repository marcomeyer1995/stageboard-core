import { randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalHostCode } from 'sync-host'

/**
 * A Headless Host's own code (#1082, docs/25 §6e): the admin of a band types it on the stage map to take this host from another
 * band it serves. Only for a host without a screen - a host with one (the desktop app, a tablet) is never handed to another
 * band this way. Made on the first start, kept in `host-code.txt` in the host's state folder and shown in the output when the
 * host starts, so it is read once while setting the host up. Delete the file to get a new one.
 *
 * Six letters and digits, as two groups of three ("K7Q-X2M") - a different length from the band code (eight digits) and the
 * PIN (four), so they are not mixed up - and without the easily confused 0/O and 1/I/L (Marco, 2026-12-08).
 */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function newHostCode(): string {
  const chars = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]!)
  return `${chars.slice(0, 3).join('')}-${chars.slice(3).join('')}`
}

/** The code in `stateDir`, made and stored on the first call. Null when the folder cannot be written (then no band can take
 * this host from another - as before). */
export function readOrCreateHostCode(stateDir: string): string | null {
  const file = join(stateDir, 'host-code.txt')
  try {
    const kept = normalHostCode(readFileSync(file, 'utf-8'))
    if (kept.length === 6) return `${kept.slice(0, 3)}-${kept.slice(3)}`
  } catch {
    // Not there yet: made below.
  }
  try {
    const code = newHostCode()
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(file, `${code}\n`, { mode: 0o600 })
    return code
  } catch (err) {
    console.error(`Could not store the host code in ${file}:`, err)
    return null
  }
}
