import { z } from 'zod'
import { BandHostEntrySchema, BandHostsSchema, HostJoinInviteSchema, HostTimeAnswerSchema, type BandHostEntry, type HostJoinInvite } from 'shared-types'

/**
 * A fresh backup joins a band (host backup, #933, docs/25 §6e) - the rules, once, for every host (#964); where the join file lives is the platform's (`BandBootstrapStore`). It reads the host list and the band
 * code from its own band database - which it only has after the first copy (#919) - so it must be
 * told once which band it backs up and where the primary is. The join file stands in until the copy
 * has brought the band's own list; the database wins as soon as it has two hosts. A file, not
 * documents seeded into the database: a seeded document and the primary's would clash when copied.
 */
export const BootstrapSchema = z.object({
  workspaceId: z.string().min(1),
  accessCode: z.string().min(1),
  hosts: BandHostsSchema,
  /** The largest `sentAt` of an invite this host accepted - a recorded invite cannot be replayed (#945). */
  lastInviteAt: z.number().int().nonnegative().optional(),
})
export type Bootstrap = z.infer<typeof BootstrapSchema>

export interface BandBootstrapStore {
  load(): Bootstrap | null
  save(bootstrap: Bootstrap): void
}

/** The host list to use: the band's own once it has two hosts, else the join file's (for its own band only). */
export function effectiveHosts(workspaceId: string, dbHosts: unknown, bootstrap: Bootstrap | null): readonly BandHostEntry[] | null {
  const own = BandHostsSchema.safeParse(dbHosts)
  if (own.success && own.data.length >= 2) return own.data
  return bootstrap && bootstrap.workspaceId === workspaceId ? bootstrap.hosts : null
}

const JoinInputSchema = z.object({
  workspaceId: z.string().trim().min(1),
  accessCode: z.string().trim().min(1),
  primaryUrl: z.string().url().startsWith('https://'),
  certFingerprint: BandHostEntrySchema.shape.certFingerprint,
})

/** `pending` only on a Headless Host that serves another band (#1082): its host code is missing from the band's list, or wrong. */
export type JoinResult = { ok: true } | { ok: false; status: 400 | 403 | 409 | 500 | 502; message: string; pending?: 'code-needed' | 'code-wrong' }

export async function joinBand(
  deps: {
    selfHostId: string
    /** This host's own address, as the other host of the band reaches it. */
    selfUrl: string
    activeWorkspaceId: () => string | null
    /** The primary's host id from its `/time`, null when it does not answer. */
    fetchPrimaryId: (url: string, fingerprint: string | undefined) => Promise<string | null>
    ensureLocalDb: (workspaceId: string) => Promise<void>
    activate: (workspaceId: string) => Promise<void>
    store: BandBootstrapStore
  },
  raw: unknown,
): Promise<JoinResult> {
  const input = JoinInputSchema.safeParse(raw)
  if (!input.success) return { ok: false, status: 400, message: input.error.issues[0]?.message ?? 'Invalid request' }
  const { workspaceId, accessCode, certFingerprint } = input.data
  const primaryUrl = input.data.primaryUrl.replace(/\/+$/, '')

  // One band's hardware runs on a host at a time: never take a host away from another band.
  const active = deps.activeWorkspaceId()
  if (active !== null && active !== workspaceId) return { ok: false, status: 409, message: 'This host already serves another band' }

  const primaryId = await deps.fetchPrimaryId(primaryUrl, certFingerprint)
  if (primaryId === null) return { ok: false, status: 502, message: 'The primary does not answer' }
  if (primaryId === deps.selfHostId) return { ok: false, status: 400, message: 'The primary is this host itself' }

  try {
    await deps.ensureLocalDb(workspaceId)
    deps.store.save({
      workspaceId,
      accessCode,
      hosts: [
        { hostId: primaryId, url: primaryUrl, ...(certFingerprint ? { certFingerprint } : {}), priority: 1 },
        { hostId: deps.selfHostId, url: deps.selfUrl, priority: 2 },
      ],
    })
    await deps.activate(workspaceId)
    return { ok: true }
  } catch {
    return { ok: false, status: 500, message: 'Could not set this host up for the band' }
  }
}

/** What the primary confirms: who it is, and the band's name. */
export interface PrimaryAnswer {
  hostId: string
  bandName: string | null
}

/** A host code as typed: letters and digits only, upper case - so "abcd-efgh", "ABCD EFGH" and "ABCDEFGH" are the same code. */
export function normalHostCode(code: string): string {
  return code.replace(/[^0-9a-z]/gi, '').toUpperCase()
}

/** Compares two host codes without telling by its timing how much of the guess was right. */
export function sameHostCode(typed: string, own: string): boolean {
  const a = normalHostCode(typed)
  const b = normalHostCode(own)
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  return diff === 0 && b.length > 0
}

/**
 * A fresh backup joins the band because a host of that band invited it (#945): the primary sees the admin's
 * new entry in the band's host list, notices the backup serves no band yet, and sends the band's code with its
 * own address and fingerprint. The code is checked with the primary (its `/workspaces/:id/roster` is
 * code-gated), so a stranger who heard the address cannot name this host for their band. The invite's `sentAt`
 * must rise, so a recorded request is worth nothing. The admin only picks the host on the stage map.
 */
/** Alias kept local for the service's type; the wire schema lives in shared-types. */
const InviteSchema = HostJoinInviteSchema
export type JoinInvite = z.infer<typeof InviteSchema>

export function joinBandInvite(deps: {
  selfHostId: string
  selfUrl: string
  activeWorkspaceId: () => string | null
  /** A platform that cannot take a band it does not hold yet (the tablet: a band's data arrives by sync) says no here: 409. */
  mayJoin?: (workspaceId: string) => boolean
  /** The primary's answer only if it confirms the band's code (and the fingerprint it presents). */
  verifyWithPrimary: (primaryUrl: string, workspaceId: string, accessCode: string, fingerprint: string | undefined) => Promise<PrimaryAnswer | null>
  /** A Headless Host's own code (#1082): a band whose list has it may take this host from the band it serves. Without one (a
   * host with a screen, a tablet), a host that serves a band refuses every other band. */
  hostCode?: () => string | null
  /** Whether this host may move its hardware to the band now (#1116): the reason it may not (a gig is running, the owner has not
   * allowed bands to take it), null when it may. Asked only when the host serves another band. */
  switchRefusal?: (workspaceId: string) => Promise<{ status: 403 | 409; message: string } | null>
  ensureLocalDb: (workspaceId: string) => Promise<void>
  activate: (workspaceId: string) => Promise<void>
  store: BandBootstrapStore
  now: () => number
}): (raw: unknown) => Promise<JoinResult> {
  return async (raw) => {
    const invite = InviteSchema.safeParse(raw)
    if (!invite.success) return { ok: false, status: 400, message: invite.error.issues[0]?.message ?? 'Invalid invite' }
    const { workspaceId, accessCode, targetHostId, fingerprint } = invite.data
    if (targetHostId !== deps.selfHostId) return { ok: false, status: 400, message: 'This invite is for another host' }
    if (invite.data.sentAt > deps.now() + 60_000 || invite.data.sentAt < (deps.store.load()?.lastInviteAt ?? -1) + 1) {
      return { ok: false, status: 409, message: 'This invite is old or was already used' }
    }
    const active = deps.activeWorkspaceId()
    const switching = active !== null && active !== workspaceId
    const ownCode = deps.hostCode?.() ?? null
    if (switching && !ownCode) return { ok: false, status: 409, message: 'This host already serves another band' }
    if (deps.mayJoin && !deps.mayJoin(workspaceId)) return { ok: false, status: 409, message: 'This host does not hold that band' }

    const primaryUrl = invite.data.primaryUrl.replace(/\/+$/, '')
    let primary: PrimaryAnswer | null = null
    try {
      primary = await deps.verifyWithPrimary(primaryUrl, workspaceId, accessCode, fingerprint)
    } catch {
      return { ok: false, status: 502, message: 'The primary does not confirm the band' }
    }
    if (!primary) return { ok: false, status: 403, message: 'The primary did not accept the band code' }
    const primaryId = primary.hostId

    // Only a band that proved its band code gets as far as the host code (#1082).
    if (switching && ownCode) {
      const typed = invite.data.hostCode
      if (!typed) return { ok: false, status: 403, message: 'This host serves another band: its host code is needed', pending: 'code-needed' }
      if (!sameHostCode(typed, ownCode)) return { ok: false, status: 403, message: 'The host code is wrong', pending: 'code-wrong' }
    }

    if (switching && deps.switchRefusal) {
      const refusal = await deps.switchRefusal(workspaceId)
      if (refusal) return { ok: false, ...refusal }
    }

    try {
      await deps.ensureLocalDb(workspaceId)
      const previous = deps.store.load()
      const hosts: BandHostEntry[] = [
        { hostId: primaryId, url: primaryUrl, ...(fingerprint ? { certFingerprint: fingerprint } : {}), priority: 1 },
        { hostId: deps.selfHostId, url: deps.selfUrl, priority: 2 },
      ]
      // Keep a previous host list if it already knows the primary's real id (#914 writes it into the band).
      if (previous?.workspaceId === workspaceId && previous.hosts.length >= 2) {
        hosts[0]!.hostId = previous.hosts.find((h) => h.priority === 1)?.hostId ?? primaryId
        hosts[1] = { ...hosts[1]!, url: previous.hosts.find((h) => h.hostId === deps.selfHostId)?.url ?? deps.selfUrl }
      }
      deps.store.save({ workspaceId, accessCode, hosts, lastInviteAt: invite.data.sentAt })
      await deps.activate(workspaceId)
      return { ok: true }
    } catch {
      return { ok: false, status: 500, message: 'Could not set this host up for the band' }
    }
  }
}

/**
 * How a host checks an invitation with the primary that sent it (#964): the primary's roster route is gated by the band's code, so a
 * 200 means the code is right; its `/time` then says who the primary is. The two requests are the platform's (pinned to the
 * fingerprint on Node, the native pin on Android); the rule is shared. `null` = the primary did not confirm. The band's name
 * comes with the roster.
 */
export function createVerifyWithPrimary(io: {
  post: (url: string, body: unknown, fingerprint: string | undefined) => Promise<unknown | null>
  get: (url: string, fingerprint: string | undefined) => Promise<unknown | null>
}): (primaryUrl: string, workspaceId: string, accessCode: string, fingerprint: string | undefined) => Promise<PrimaryAnswer | null> {
  return async (primaryUrl, workspaceId, accessCode, fingerprint) => {
    const base = primaryUrl.replace(/\/+$/, '')
    const confirmed = await io.post(`${base}/workspaces/${encodeURIComponent(workspaceId)}/roster`, { code: accessCode }, fingerprint)
    if (!confirmed) return null
    const hostId = HostTimeAnswerSchema.safeParse(await io.get(`${base}/time`, fingerprint)).data?.hostId
    if (!hostId) return null
    const name = (confirmed as { workspaceName?: unknown }).workspaceName
    return { hostId, bandName: typeof name === 'string' && name.trim() ? name : null }
  }
}
