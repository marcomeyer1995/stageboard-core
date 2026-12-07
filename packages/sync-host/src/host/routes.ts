import {
  MIN_PLAYER_PROTOCOL,
  PROTOCOL_VERSION,
  ActivateProfileRequestSchema,
  CreateMemberRequestSchema,
  DeviceInfoReportSchema,
  FlashReportSchema,
  JoinAsMemberRequestSchema,
  MasterHeartbeatReportSchema,
  PresenceReportSchema,
  ReadyReportSchema,
  RemoveMemberRequestSchema,
  ResetMemberPasswordRequestSchema,
  RosterRequestSchema,
  SetMemberAdminRequestSchema,
  SetOwnPinRequestSchema,
  VerifyAdminPinRequestSchema,
} from 'shared-types'
import type { z } from 'zod'
import type { BandCatalog } from './bandCatalog.js'
import { createBandRoutes } from './bandRoutes.js'
import { createChannelRoutes } from './channelRoutes.js'
import { createSpeechRoutes, type SpeechPorts } from './speechRoutes.js'
import { createLookupRoutes, type LookupPorts } from './lookupRoutes.js'
import type { HostChannels } from './channels/index.js'
import type { BandJoin } from './bandJoin.js'
import type { JoinResult } from './hostJoin.js'
import type { BandMembers } from './bandMembers.js'
import type { LeaseStatus } from './leaseKeeper.js'
import type { HostDeviceInfo } from './deviceInfo.js'
import type { HostPresence } from './presence.js'
import type { HostCapabilities, StateFieldLookup } from 'shared-types'
import { rosterOfProfileDocs } from './roster.js'

/**
 * The routes every host answers the same way (host module, #949): who it is, the alive signal, the band
 * invitation, the login for the copy, audio, presence and the master's heartbeat, the roster, the Device Ledger,
 * flash messages, joining a band and its members. One table, in the shape both platforms can use as it is: the
 * laptop registers each entry with Fastify (`pattern` is Fastify's own `:param` notation), the tablet matches an
 * incoming path against it (`matchHostRoute`). No Node API, no DOM; what differs between the platforms comes in
 * through `HostRoutesDeps`.
 *
 * Not here (platform-specific for now): the streams (Fastify's raw reply / the native server), the database
 * proxy and its logins, and `/host/info`.
 */

export interface HostRouteRequest {
  method: string
  path: string
  /** `:name` segments of the pattern, as they stand in the path (still URL-encoded). */
  params: Readonly<Record<string, string>>
  query: Readonly<Record<string, string>>
  /** The `Authorization` header, if the request carried one. */
  authorization?: string
  /** The address the request came from (the Device Ledger shows it), if the platform knows it. */
  remoteAddress?: string
  /** JSON parsed; an upload as bytes. */
  body?: unknown
}

export interface HostRouteResponse {
  status: number
  /** JSON body; absent for 204 and for bytes. */
  body?: unknown
  binary?: { data: Uint8Array; contentType: string }
  /** Extra response headers (`Retry-After`). */
  headers?: Record<string, string>
}

export interface HostRoute {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** Fastify-style, e.g. `/workspaces/:workspaceId/master-heartbeat`. */
  pattern: string
  handle: (request: HostRouteRequest) => Promise<HostRouteResponse>
}

/** The audio tracks a host holds, by variant and track. Bytes in, bytes out. */
export interface HostAudio {
  get: (variantId: string, trackId: string) => Promise<Uint8Array | null>
  put: (variantId: string, trackId: string, data: Uint8Array) => Promise<void>
  remove: (variantId: string, trackId: string) => Promise<void>
}

/** An id becomes part of a storage key, so no separators or control characters (the Host's rule). */
const SAFE_AUDIO_ID = /^[a-zA-Z0-9-]+$/
export const isSafeAudioId = (id: string): boolean => SAFE_AUDIO_ID.test(id)

/** The part of the lease service the routes read and feed. */
export interface HostRoutesLease {
  bandTime(): number
  epoch(): number
  /** The host is the band's host right now - what `/time` announces. */
  isBandHost(): boolean
  /** The host has taken over (the role), which is what a lease answer reports. */
  isActive(): boolean
  outdated(): boolean
  status(): LeaseStatus | null
  /** The listed backup serves another band and needs its host code, or got a wrong one (#1082). */
  backupJoin(): 'code-needed' | 'code-wrong' | null
  clockOffsetMs(): number | null
  receive(raw: unknown): Promise<'accepted' | 'ignored'>
}

export interface HostRoutesDeps {
  hostId: string
  lease: HostRoutesLease
  /** The band this host is set up for - null for a fresh backup that has none yet (the primary invites it then). */
  activeWorkspaceId: () => string | null
  /** Whether this host serves the band right now - a passive backup serves nothing. The band is passed where the
   * route has one, so a host that holds several bands can serve the ones it hosts while another is passive. Absent:
   * always (the laptop's behaviour). */
  serving?: (workspaceId?: string) => boolean
  /** More fields for `/host/lease-status` (the laptop adds its copy and the audio mirror). */
  hostLeaseExtra?: () => Record<string, unknown>
  /** The primary teaching this host its band (#945). */
  acceptInvite: (raw: unknown) => Promise<JoinResult>
  /** The returned primary asking for a login to copy this host's data (#919). */
  issueAccount: (raw: unknown) => Promise<{ username: string; password: string } | null>
  /** The tracks this host serves. Absent: the routes are not registered - the tablet's native server answers `/audio` itself, so
   * a track never crosses the app's bridge (#781: a track as Base64 text ran the Fire's 128 MB Java heap out). */
  audio?: HostAudio
  /** How a device becomes a member and an admin PIN is checked, for a band this host holds (null: not this host's band).
   * Absent: the host does not answer these routes. */
  joinBand?: (workspaceId: string) => BandJoin | null
  /** Who manages the members of a band this host holds (null: not this host's band). Absent: not registered. */
  members?: (workspaceId: string) => BandMembers | null
  /** Founding, listing, deleting, renaming, the access code, the master mode and the Device Ledger's block/remove
   * (#962). Absent: the host answers none of these itself. */
  bands?: BandCatalog
  /** The live channels (#962): when given, the routes that feed them join the table. */
  channels?: HostChannels
  /** The state fields of an add-on this host knows (`ChannelRoutesDeps.deviceStateFields`). */
  deviceStateFields?: (addonId: string) => StateFieldLookup | null
  /** The spoken announcements' engine (#964): a host that has one passes its ports and the speech routes join the table. */
  speech?: SpeechPorts
  /** The song look-up providers (#964): same shape - the routes join the table when a host passes its providers. */
  lookup?: LookupPorts
  /** What this device can do now (#962): every host answers `GET /host/capabilities`. */
  capabilities?: () => HostCapabilities | Promise<HostCapabilities>
  /** A line for the host's log. */
  log?: (message: string, meta: Record<string, unknown>) => void
  /** What the host knows about each device (the Device Ledger). */
  deviceInfo: HostDeviceInfo
  /** The band as a joining device sees it, read from the band's own data. */
  band: {
    /** The band's standing access code and its name, or null for a band this host does not hold. */
    accessCode: (workspaceId: string) => Promise<{ code: string; name: string } | null>
    /** The band's `profiles:*` documents. */
    profileDocs: (workspaceId: string) => Promise<Record<string, unknown>[]>
  }
  /** The presence store (`createHostPresence`): reports, the master's heartbeat, the Ready Check and flash messages land here. */
  presence: HostPresence
  /** false: this host does not serve that band (the tablet serves the bands it hosts; absent: every band, as the
   * laptop does). */
  servesBand?: (workspaceId: string) => boolean | Promise<boolean>
  /** Whether the login in `authorization` is a device of the band - a flash message puts text onto every tablet, so it
   * needs one (the reports do not: they only tell which already-visible roster member is active). */
  isBandDevice: (workspaceId: string, authorization: string | undefined) => Promise<boolean>
}

const json = (status: number, body: unknown): HostRouteResponse => ({ status, body })
const fromJoin = (r: { status: number; body: unknown; headers?: Record<string, string> }): HostRouteResponse => ({ status: r.status, body: r.body, ...(r.headers ? { headers: r.headers } : {}) })
const passive = (): HostRouteResponse => json(503, { error: 'passive', reason: 'This host is the backup and is not serving the band.' })

/** `decodeURIComponent` that gives "" instead of throwing - an undecodable id is simply not a safe one. */
const safeDecode = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return ''
  }
}

/** The member routes: body checked first (400), then the band guard (404 for a band this host does not serve, 503
 * while passive), then the band - one this host does not hold answers like a wrong login, so it never tells which
 * bands exist. */
function memberRoutes(membersOf: (workspaceId: string) => BandMembers | null, refuseBand: (workspaceId: string) => Promise<HostRouteResponse | null>): HostRoute[] {
  const route = <T extends z.ZodType>(
    method: HostRoute['method'],
    pattern: string,
    schema: T,
    run: (members: BandMembers, profileId: string, body: z.infer<T>) => ReturnType<BandMembers['create']>,
  ): HostRoute => ({
    method,
    pattern,
    handle: async (request) => {
      const asked = schema.safeParse(request.body)
      if (!asked.success) return json(400, { status: 'error', message: asked.error.issues[0]?.message })
      const workspaceId = safeDecode(request.params.workspaceId ?? '')
      const refused = await refuseBand(workspaceId)
      if (refused) return refused
      const members = membersOf(workspaceId)
      if (!members) return json(403, { status: 'error', message: "Not this workspace's admin" })
      const answer = await run(members, safeDecode(request.params.profileId ?? ''), asked.data)
      return fromJoin(answer)
    },
  })
  const base = '/workspaces/:workspaceId'
  return [
    route('POST', `${base}/members`, CreateMemberRequestSchema, (m, _id, body) => m.create(body)),
    route('POST', `${base}/members/:profileId/admin`, SetMemberAdminRequestSchema, (m, id, body) => m.setAdmin(id, body)),
    route('DELETE', `${base}/members/:profileId`, RemoveMemberRequestSchema, (m, id, body) => m.remove(id, body)),
    route('POST', `${base}/members/:profileId/reset-password`, ResetMemberPasswordRequestSchema, (m, id, body) => m.resetPin(id, body)),
    route('POST', `${base}/members/:profileId/set-pin`, SetOwnPinRequestSchema, (m, id, body) => m.setOwnPin(id, body)),
    route('POST', `${base}/members/:profileId/activate`, ActivateProfileRequestSchema, (m, id, body) => m.activate(id, body)),
  ]
}

export function createHostRoutes(deps: HostRoutesDeps): HostRoute[] {
  const serving = (workspaceId?: string) => deps.serving?.(workspaceId) ?? true
  const joinBand = deps.joinBand
  const membersOf = deps.members
  const notThisBand = () => json(404, { error: 'not_found', reason: 'Not the band of this host.' })
  /** A body that is no request is 400 for anyone (it tells a stranger nothing); then 404 for a band this host does not
   * serve at all, 503 while it is not serving it right now. `null` = serve it. */
  const refuseBand = async (workspaceId: string): Promise<HostRouteResponse | null> => {
    if (deps.servesBand && !(await deps.servesBand(workspaceId))) return notThisBand()
    return serving(workspaceId) ? null : passive()
  }
  /** A report route: body first, then the band guard; else `record` and 204. */
  const presenceRoute = <T,>(pattern: string, schema: { safeParse: (body: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, record: (workspaceId: string, body: T, request: HostRouteRequest) => void): HostRoute => ({
    method: 'POST',
    pattern,
    handle: async (request) => {
      const parsed = schema.safeParse(request.body)
      if (!parsed.success) return json(400, { status: 'error', message: parsed.error.issues[0]?.message })
      const workspaceId = safeDecode(request.params.workspaceId ?? '')
      const refused = await refuseBand(workspaceId)
      if (refused) return refused
      record(workspaceId, parsed.data, request)
      return { status: 204 }
    },
  })
  const audioIds = (params: HostRouteRequest['params']) => ({ variantId: safeDecode(params.variantId ?? ''), trackId: safeDecode(params.trackId ?? '') })

  const audioRoutes = (audio: HostAudio): HostRoute[] => [
    {
      method: 'GET',
      pattern: '/audio/:variantId/:trackId',
      handle: async (request) => {
        if (!serving()) return passive()
        const { variantId, trackId } = audioIds(request.params)
        if (!isSafeAudioId(variantId) || !isSafeAudioId(trackId)) return json(400, { status: 'error', message: 'Invalid variantId or trackId' })
        const data = await audio.get(variantId, trackId)
        // The client carries the real mime type in the track's own data and builds its Blob with it.
        return data === null ? json(404, { status: 'error', message: 'Track not found' }) : { status: 200, binary: { data, contentType: 'application/octet-stream' } }
      },
    },
    {
      method: 'PUT',
      pattern: '/audio/:variantId/:trackId',
      handle: async (request) => {
        if (!serving()) return passive()
        const { variantId, trackId } = audioIds(request.params)
        if (!isSafeAudioId(variantId) || !isSafeAudioId(trackId)) return json(400, { status: 'error', message: 'Invalid variantId or trackId' })
        if (!(request.body instanceof Uint8Array)) return json(400, { status: 'error', message: 'A track is sent as bytes' })
        await audio.put(variantId, trackId, request.body)
        return { status: 204 }
      },
    },
    {
      method: 'DELETE',
      pattern: '/audio/:variantId/:trackId',
      handle: async (request) => {
        if (!serving()) return passive()
        const { variantId, trackId } = audioIds(request.params)
        if (!isSafeAudioId(variantId) || !isSafeAudioId(trackId)) return json(400, { status: 'error', message: 'Invalid variantId or trackId' })
        await audio.remove(variantId, trackId)
        return { status: 204 }
      },
    },
  ]

  const routes: HostRoute[] = [
    { method: 'GET', pattern: '/time', handle: async () => json(200, { serverTime: deps.lease.bandTime(), hostId: deps.hostId, epoch: deps.lease.epoch(), active: deps.lease.isBandHost(), protocol: PROTOCOL_VERSION, minPlayerProtocol: MIN_PLAYER_PROTOCOL }) },
    { method: 'GET', pattern: '/health', handle: async () => json(200, { status: 'ok' }) },
    ...(deps.capabilities ? [{ method: 'GET' as const, pattern: '/host/capabilities', handle: async () => json(200, await deps.capabilities!()) }] : []),
    {
      method: 'GET',
      pattern: '/host/active-workspace/admins',
      // Only names and ids, only for the band the host is set up for: no band in the path, so it cannot list any other
      // band's roster (a PIN is still needed to do anything with them).
      handle: async () => {
        const workspaceId = deps.activeWorkspaceId()
        if (!workspaceId) return json(404, { status: 'error', message: 'No workspace is active on this host' })
        const members = rosterOfProfileDocs(await deps.band.profileDocs(workspaceId))
        return json(200, { workspaceId, admins: members.filter((m) => m.isAdmin).map(({ profileId, name }) => ({ profileId, name })) })
      },
    },
    { method: 'GET', pattern: '/host/active-workspace', handle: async () => json(200, { activeWorkspaceId: deps.activeWorkspaceId() }) },
    {
      method: 'GET',
      pattern: '/host/lease-status',
      handle: async () =>
        json(200, { lease: deps.lease.status(), clockOffsetMs: deps.lease.clockOffsetMs(), active: deps.lease.isActive(), epoch: deps.lease.epoch(), outdated: deps.lease.outdated(), backupJoin: deps.lease.backupJoin(), ...(deps.hostLeaseExtra?.() ?? {}) }),
    },
    {
      method: 'POST',
      pattern: '/host/lease',
      handle: async (request) => {
        const accepted = (await deps.lease.receive(request.body)) === 'accepted'
        return json(200, { accepted, epoch: deps.lease.epoch(), active: deps.lease.isActive() })
      },
    },
    {
      method: 'POST',
      pattern: '/host/join-band-invite',
      handle: async (request) => {
        const result = await deps.acceptInvite(request.body)
        if (result.ok) return json(200, { status: 'ok' })
        // A Headless Host that serves another band and has no (or the wrong) host code from the band (#1082): 202, so the
        // primary reads the answer like any other and the stage map can ask the admin for the code.
        if (result.pending) return json(202, { status: result.pending, message: result.message })
        return json(result.status, { status: 'error', message: result.message })
      },
    },
    {
      method: 'POST',
      pattern: '/host/replication-account',
      handle: async (request) => {
        const account = await deps.issueAccount(request.body)
        return account ? json(200, account) : json(403, {})
      },
    },
    // A host whose shell serves the audio itself (the tablet's native server, #781) leaves `audio` out: its tracks never pass through here.
    ...(deps.audio ? audioRoutes(deps.audio) : []),
    presenceRoute('/workspaces/:workspaceId/presence/report', PresenceReportSchema, (ws, report) => deps.presence.setEntry(ws, report.deviceId, report.profileId)),
    presenceRoute('/workspaces/:workspaceId/master-heartbeat', MasterHeartbeatReportSchema, (ws, beat) => deps.presence.setMasterHeartbeat(ws, beat.deviceId)),
    presenceRoute('/workspaces/:workspaceId/ready-check/report', ReadyReportSchema, (ws, answer) => deps.presence.setReady(ws, answer.checkId, answer.profileId)),
    {
      method: 'POST',
      pattern: '/workspaces/:workspaceId/roster',
      handle: async (request) => {
        const asked = RosterRequestSchema.safeParse(request.body)
        if (!asked.success) return json(400, { status: 'error', message: asked.error.issues[0]?.message })
        const workspaceId = safeDecode(request.params.workspaceId ?? '')
        const refused = await refuseBand(workspaceId)
        if (refused) return refused
        const access = await deps.band.accessCode(workspaceId)
        if (!access || asked.data.code !== access.code) return json(403, { status: 'error', message: 'Wrong code' })
        return json(200, { workspaceId, workspaceName: access.name, members: rosterOfProfileDocs(await deps.band.profileDocs(workspaceId)) })
      },
    },
    {
      method: 'GET',
      pattern: '/workspaces/:workspaceId/device-info',
      handle: async (request) => {
        const workspaceId = safeDecode(request.params.workspaceId ?? '')
        const refused = await refuseBand(workspaceId)
        if (refused) return refused
        // Polled, not streamed: the page is already near the browser's per-origin connection cap (the Host's reasoning).
        return json(200, deps.deviceInfo.snapshot(workspaceId))
      },
    },
    presenceRoute('/workspaces/:workspaceId/device-info/report', DeviceInfoReportSchema, (ws, report, request) => deps.deviceInfo.report(ws, report, request.remoteAddress)),
    {
      method: 'POST',
      pattern: '/workspaces/:workspaceId/flash',
      handle: async (request) => {
        // A body that is no message is 400 for anyone (it tells a stranger nothing); only then is the login asked.
        const flash = FlashReportSchema.safeParse(request.body)
        if (!flash.success) return json(400, { status: 'error', message: flash.error.issues[0]?.message })
        const workspaceId = safeDecode(request.params.workspaceId ?? '')
        const refused = await refuseBand(workspaceId)
        if (refused) return refused
        if (!(await deps.isBandDevice(workspaceId, request.authorization))) return json(401, { status: 'error', message: 'Only a device of this band can send flash messages' })
        return json(201, deps.presence.setFlash(workspaceId, flash.data.text, flash.data.from, flash.data.to))
      },
    },
    ...(joinBand ? ([
    {
      method: 'POST',
      pattern: '/workspaces/:workspaceId/join/:profileId',
      handle: async (request) => {
        const asked = JoinAsMemberRequestSchema.safeParse(request.body)
        if (!asked.success) return json(400, { status: 'error', message: asked.error.issues[0]?.message })
        const workspaceId = safeDecode(request.params.workspaceId ?? '')
        const refused = await refuseBand(workspaceId)
        if (refused) return refused
        // A band this host does not hold answers like a wrong code: it must not tell which bands exist.
        const band = joinBand(workspaceId)
        if (!band) return json(403, { status: 'error', message: 'Wrong code' })
        return fromJoin(await band.join(safeDecode(request.params.profileId ?? ''), asked.data))
      },
    },
    {
      method: 'POST',
      pattern: '/workspaces/:workspaceId/verify-admin-pin',
      handle: async (request) => {
        const asked = VerifyAdminPinRequestSchema.safeParse(request.body)
        if (!asked.success) return json(400, { status: 'error', message: asked.error.issues[0]?.message })
        const workspaceId = safeDecode(request.params.workspaceId ?? '')
        const refused = await refuseBand(workspaceId)
        if (refused) return refused
        const band = joinBand(workspaceId)
        if (!band) return json(403, { status: 'error', message: 'Wrong admin or PIN' })
        return fromJoin(await band.verifyPin(asked.data))
      },
    },
    ] satisfies HostRoute[]) : []),
    ...(membersOf ? memberRoutes(membersOf, refuseBand) : []),
    ...(deps.bands ? createBandRoutes(deps.bands) : []),
    ...(deps.speech ? createSpeechRoutes(deps.speech) : []),
    ...(deps.lookup ? createLookupRoutes(deps.lookup) : []),
    ...(deps.channels ? createChannelRoutes({ channels: deps.channels, refuseBand, isBandDevice: deps.isBandDevice, ...(deps.deviceStateFields ? { deviceStateFields: deps.deviceStateFields } : {}), log: deps.log }) : []),
  ]
  return routes
}

/**
 * The route a request path and method belong to, with its params - for a platform that has no router of its own. When several patterns
 * match, the one with more literal segments wins (`/host/info` before `/host/:id`), as in Fastify; on a tie, the first in the table.
 */
export function matchHostRoute(routes: readonly HostRoute[], method: string, path: string): { route: HostRoute; params: Record<string, string> } | null {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path
  const parts = clean.split('/')
  let best: { route: HostRoute; params: Record<string, string>; literals: number } | null = null
  for (const route of routes) {
    if (route.method !== method.toUpperCase()) continue
    const pattern = route.pattern.split('/')
    if (pattern.length !== parts.length) continue
    const params: Record<string, string> = {}
    let ok = true
    let literals = 0
    for (let i = 0; i < pattern.length; i++) {
      const want = pattern[i]!
      if (want.startsWith(':')) params[want.slice(1)] = parts[i]!
      else if (want !== parts[i]) {
        ok = false
        break
      } else literals++
    }
    if (ok && (!best || literals > best.literals)) best = { route, params, literals }
  }
  return best ? { route: best.route, params: best.params } : null
}
