/**
 * The sealed part of a band backup (#1126): the documents that let a band be set up again from the file alone - its access doc
 * (band code, name), the logins, the PIN verifiers and the host roster - encrypted with the band code. Without the code the file
 * holds the band's content but cannot become the band; with it, it can (Marco, 2026-12-10: the band code is the only barrier, and
 * an 8-digit code is enough for the band's own file - no warning).
 *
 * AES-GCM with a key from PBKDF2 (SHA-256) over the band code and a random salt. A wrong code fails the GCM check - nothing is
 * half-decrypted.
 */

export interface SealedPart {
  /** How the key was made, so a later file can choose differently. */
  kdf: { name: 'PBKDF2-SHA256'; iterations: number; salt: string }
  iv: string
  /** The encrypted JSON of the documents, base64. */
  data: string
}

/** Each try costs an attacker this many hashes; a tablet derives the key in about a second. */
const ITERATIONS = 600_000

/** The band code typed does not open the sealed part. */
export class WrongBandCodeError extends Error {
  constructor() {
    super('The band code does not match this backup')
    this.name = 'WrongBandCodeError'
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Spaces and dashes typed with the code do not count - the code is its digits. */
export function normalizeBandCode(code: string): string {
  return code.replace(/[\s-]/g, '')
}

async function keyFor(code: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(normalizeBandCode(code)), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

export async function seal(docs: readonly unknown[], code: string, iterations: number = ITERATIONS): Promise<SealedPart> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await keyFor(code, salt, iterations)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(docs)))
  return { kdf: { name: 'PBKDF2-SHA256', iterations, salt: toBase64(salt) }, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) }
}

/** The sealed documents - `WrongBandCodeError` when the code does not open them. */
export async function unseal(part: SealedPart, code: string): Promise<unknown[]> {
  if (part.kdf?.name !== 'PBKDF2-SHA256') throw new Error('Unknown backup encryption')
  const key = await keyFor(code, fromBase64(part.kdf.salt), part.kdf.iterations)
  let plain: ArrayBuffer
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(part.iv) }, key, fromBase64(part.data))
  } catch {
    throw new WrongBandCodeError()
  }
  const docs: unknown = JSON.parse(new TextDecoder().decode(plain))
  if (!Array.isArray(docs)) throw new Error('Damaged backup')
  return docs
}
