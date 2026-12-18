import { z } from 'zod'
import { AnnouncementSettingsSchema } from './speech.js'

/**
 * What "Geprobt" in the Bibliothek counts (Marco, 2026-10-07): Gig-mode plays of the band either
 * in the last `days` days or in the last `shows` shows. Band-wide - every member sees the same.
 */
export const RehearsalWindowSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('days'), days: z.number().int().positive() }),
  z.object({ kind: z.literal('shows'), shows: z.number().int().positive() }),
])
export type RehearsalWindow = z.infer<typeof RehearsalWindowSchema>

export const DEFAULT_REHEARSAL_WINDOW: RehearsalWindow = { kind: 'days', days: 90 }

/** Ready-made texts for "+ Kommentar" in the song editor (#608) - the band's own, managed in
 * System → Band. Until the band changes them, these defaults are offered. */
export const DEFAULT_COMMENT_TEMPLATES: readonly string[] = ['A cappella', 'Build-up', 'Solo 8 Takte', 'Auf Drummer achten']

/**
 * One host the band's devices may follow (host backup, #912, docs/25 §6e). `certFingerprint` is what
 * the native app's pinning compares against (SHA-256, lowercase hex, no separators - same form as
 * `GET /host/info`); a band's admin enters it once, so every device can switch to the backup
 * without having confirmed its certificate itself (Marco, 2026-11-17). Absent for a host without pinning.
 */
export const BandHostEntrySchema = z.object({
  hostId: z.string().min(1),
  url: z.string().url().startsWith('https://'),
  certFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** The stage-map box this host runs on (docs/31) - the map sets the roles, so it must find the box again. */
  equipmentId: z.string().min(1).optional(),
  /** 1 = the primary, 2 = the backup. */
  priority: z.union([z.literal(1), z.literal(2)]),
  /** A Headless Host's code (#1082), typed in by the admin: with it, the host leaves another band it serves for this one. */
  hostCode: z.string().trim().min(1).max(32).optional(),
})
export type BandHostEntry = z.infer<typeof BandHostEntrySchema>

/** The band's hosts: at most a primary and one backup (the data model leaves room for a longer chain). */
export const BandHostsSchema = z
  .array(BandHostEntrySchema)
  .max(2)
  .refine((hosts) => new Set(hosts.map((h) => h.hostId)).size === hosts.length, 'hostId repeated')
  .refine((hosts) => new Set(hosts.map((h) => h.priority)).size === hosts.length, 'priority repeated')

/** The hosts, primary first, whatever order they are stored in. */
export function hostsByPriority(hosts: readonly BandHostEntry[] | undefined): BandHostEntry[] {
  return [...(hosts ?? [])].sort((a, b) => a.priority - b.priority)
}

/**
 * The band network (#1183): the one Wi-Fi the band's devices and the host meet in - a band hotspot (an Android Wi-Fi Direct group or a
 * computer's hotspot, both with a fixed name) or a router / the venue's Wi-Fi. Chosen once by an admin; the invite code carries it.
 * The password is the band's anyway: every member needs it to join.
 */
export const BandNetworkSchema = z.object({
  ssid: z.string().trim().min(1).max(32),
  /** WPA2: 8-63 characters; empty for an open network. */
  password: z.string().refine((p) => p === '' || (p.length >= 8 && p.length <= 63), 'password length'),
  kind: z.enum(['hotspot', 'router']),
})
export type BandNetwork = z.infer<typeof BandNetworkSchema>

/** Settings that apply to the whole band - one document (id "band"); only admins may change it. */
export const BandSettingsSchema = z.object({
  id: z.literal('band'),
  rehearsalWindow: RehearsalWindowSchema.optional(),
  commentTemplates: z.array(z.string().min(1)).optional(),
  /** What each device gets at the Rig-Check's cue times (#464, docs/24 §3): one ready-made command
   * per device; a device without one is left alone. */
  rigCheckCues: z
    .array(z.object({ targetLogicalDeviceId: z.string().min(1), type: z.string().min(1), payload: z.record(z.string(), z.unknown()) }))
    .optional(),
  /** Categories the Nachbericht does not record (#673) - absent or empty: everything is recorded.
   * Kept as the list of what is OFF, so a category added later starts recorded. Admins only. */
  showLogOff: z.array(z.string()).optional(),
  /** How far after Play the first sound of a fresh song lies, ms (PLAY_LEAD_LIMITS) - absent:
   * DEFAULT_PLAY_LEAD_MS. Long enough for the Play to reach every device and for the slowest output
   * to schedule it (Marco, 2026-11-06: set it in Bühne, a device that needed more says so). */
  playLeadMs: z.number().int().optional(),
  /** The primary host and the backup devices may follow (#912); absent: the one paired host only. */
  hosts: BandHostsSchema.optional(),
  /** Spoken part names and count-in (#63) - a function of StageBoard, switched here (2026-11-30); the voice is the Piper add-on's. */
  announcements: AnnouncementSettingsSchema.optional(),
  /** Where the band's devices and the host meet (#1183); absent: not chosen yet. */
  network: BandNetworkSchema.optional(),
})
export type BandSettings = z.infer<typeof BandSettingsSchema>

/** 1000 ms (measured 2026-11-06): the Fire needed ~880 ms - Play arriving ~170 ms late, native output
 * 611 ms - and played the first sound ~200 ms late at 800; at 1100 all three devices were in sync. */
export const DEFAULT_PLAY_LEAD_MS = 1000
export const PLAY_LEAD_LIMITS = { min: 200, max: 3000, step: 100 } as const
