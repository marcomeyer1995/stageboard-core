import { z } from 'zod'

/**
 * What every open StageBoard app says about itself on the network (#1131, docs/39 layer 2): DNS-SD service `_sbdevice._tcp`, the fields
 * below in its TXT record. A venue's Wi-Fi is shared with strangers, so it carries no band names and no people: a band appears only as
 * a tag its own devices can match (`bandTag`). An announcement is a hint, never proof - becoming a host still goes through the band code
 * and the pinned certificate.
 */
export const DEVICE_SERVICE_TYPE = '_sbdevice._tcp'

/** What a device can do, as far as the others need to know before it is on the map. Unknown words from newer apps are kept. */
export const DEVICE_CAPABILITIES = ['host', 'midi', 'native-audio'] as const

export const DeviceAnnouncementSchema = z.object({
  /** The device id (`stageboard-device-id`). */
  id: z.string().min(1).max(64),
  name: z.string().max(60),
  /** The app build (`VITE_APP_VERSION_CODE`), 0 for a dev build. */
  version: z.number().int().nonnegative(),
  capabilities: z.array(z.string().min(1).max(24)).max(16),
  /** The host role it plays right now, and for which band (as a tag). */
  role: z.enum(['host', 'backup']).nullable(),
  roleBand: z.string().nullable(),
  /** Tags of the bands this device holds. */
  bands: z.array(z.string()).max(16),
  /** Where its host listens and the certificate it presents, when it may become host (#1132): the stage map names it host with these,
   * nobody types an address. Pinning still compares the fingerprint when a device connects. */
  hostPort: z.number().int().min(1).max(65535).nullable(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
})
export type DeviceAnnouncement = z.infer<typeof DeviceAnnouncementSchema>

/** TXT values stay short: DNS-SD caps one key=value at 255 bytes, and the whole record should fit one packet. */
const MAX_VALUE = 200

/** The TXT record of an announcement, key -> value. */
export function announcementTxt(a: DeviceAnnouncement): Record<string, string> {
  const txt: Record<string, string> = {
    v: '1',
    id: a.id,
    n: a.name.slice(0, 60),
    av: String(a.version),
    c: a.capabilities.join(','),
    b: a.bands.join(',').slice(0, MAX_VALUE),
  }
  if (a.hostPort !== null && a.fingerprint !== null) {
    txt.hp = String(a.hostPort)
    txt.fp = a.fingerprint
  }
  if (a.role && a.roleBand) {
    txt.r = a.role
    txt.rb = a.roleBand
  }
  return txt
}

/** An announcement read back from a TXT record, or null when it is not one (another app, an older format). */
export function announcementFromTxt(txt: Readonly<Record<string, string | undefined>>): DeviceAnnouncement | null {
  if (txt.v !== '1' || !txt.id) return null
  const list = (value: string | undefined) => (value ? value.split(',').filter((x) => x !== '') : [])
  const role = txt.r === 'host' || txt.r === 'backup' ? txt.r : null
  const parsed = DeviceAnnouncementSchema.safeParse({
    id: txt.id,
    name: txt.n ?? '',
    version: Number(txt.av ?? 0) || 0,
    capabilities: list(txt.c),
    role: role && txt.rb ? role : null,
    roleBand: role && txt.rb ? txt.rb : null,
    bands: list(txt.b),
    hostPort: txt.hp && txt.fp ? Number(txt.hp) : null,
    fingerprint: txt.hp && txt.fp ? txt.fp : null,
  })
  return parsed.success ? parsed.data : null
}

/** Length of a band tag in hex: 48 bits - no two bands of one network meet, and nobody learns the id from it. */
const TAG_HEX = 12

/**
 * A band as it appears on the network: the first 48 bits of SHA-256 over its id. The id is a random UUID that only members hold, so a
 * stranger cannot tell which band it is; the band's own devices compute the same tag and match it.
 */
export async function bandTag(workspaceId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`stageboard-band:${workspaceId}`))
  return [...new Uint8Array(digest)]
    .slice(0, TAG_HEX / 2)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}
