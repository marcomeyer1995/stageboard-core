import PouchDB from 'pouchdb-browser'
import { BAND_SETTINGS_DOC_ID } from 'sync-host'
import { startOwnHost } from '../host/ownHost'
import { useActiveProfileStore } from '../store/useActiveProfileStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { uploadTrack } from './audioClient'
import { cacheKey, getCached } from './audioCache'
import { getHostUrl } from './hostUrl'
import { randomId } from './id'
import { getWorkspaceDb, LOCAL_DB_OPTIONS, localDbName } from './workspaceDb'

/**
 * Switching a host on for a band set up again from its backup (#1126, Marco 2026-12-10). After a restore the band has no host;
 * switching one on decides what it becomes:
 *
 * - **repair**: the same band - same id, same band code, every login and PIN. Old devices and old hosts that come back merge
 *   with it as usual: for a lost or broken device.
 * - **fresh**: a new band from the backup's state - new id, new band code. Old devices stay out. Logins are tied to the band id,
 *   so they do not come along; the PINs do (`anchor:<profile>`): everyone picks their name again, an admin with the old PIN.
 *
 * Either way the band's old host list is dropped - devices would otherwise follow it to the old host - and this device's host
 * takes the audio from this device's cache, the only place the backup's audio is.
 */
export type RestoredBandMode = 'repair' | 'fresh'

export type SwitchOnResult = { ok: true; uploaded: number; missing: number } | { ok: false; error: string }

/** The kinds a fresh copy leaves behind: the old band's code and logins. */
const NOT_IN_FRESH_COPY = ['workspace:', 'account:']

type Doc = Record<string, unknown> & { _id: string; _rev?: string }

/** Drops the band's host list (`band-settings:band`), keeping every other setting. */
async function dropHostList(db: PouchDB.Database): Promise<void> {
  const settings = (await db.get(BAND_SETTINGS_DOC_ID).catch(() => null)) as (Doc & { hosts?: unknown }) | null
  if (!settings || settings.hosts === undefined) return
  const rest: Doc = { ...settings }
  delete rest.hosts
  await db.put(rest)
}

/** Copies the band into a new id's database - all but the old code and logins - and returns the new id. */
async function copyToNewBand(fromId: string): Promise<string> {
  const toId = randomId()
  const rows = await getWorkspaceDb(fromId).allDocs({ include_docs: true, attachments: true })
  const docs = rows.rows.flatMap((row) => {
    const doc = row.doc as Doc | undefined
    if (!doc || doc._id.startsWith('_') || NOT_IN_FRESH_COPY.some((prefix) => doc._id.startsWith(prefix))) return []
    const copy: Doc = { ...doc }
    delete copy._rev
    return [copy]
  })
  const target = new PouchDB(localDbName(toId), LOCAL_DB_OPTIONS)
  await target.bulkDocs(docs)
  await dropHostList(target as unknown as PouchDB.Database)
  return toId
}

/** Every track of the band that this device has cached, to the host - returns how many went up and how many are missing. */
async function uploadBandAudio(workspaceId: string, onStatus: (done: number) => void): Promise<{ uploaded: number; missing: number }> {
  const rows = await getWorkspaceDb(workspaceId).allDocs({ include_docs: true, startkey: 'song-variants:', endkey: 'song-variants:￰' })
  let uploaded = 0
  let missing = 0
  for (const row of rows.rows) {
    const variant = row.doc as { id?: unknown; tracks?: { id?: unknown; fileRev?: unknown }[] } | undefined
    if (typeof variant?.id !== 'string') continue
    for (const track of variant.tracks ?? []) {
      if (typeof track.id !== 'string') continue
      const blob = await getCached(cacheKey(variant.id, track.id, typeof track.fileRev === 'number' ? track.fileRev : undefined))
      if (!blob || (await uploadTrack(variant.id, track.id, blob)).status !== 'ok') {
        missing++
        continue
      }
      uploaded++
      onStatus(uploaded)
    }
  }
  return { uploaded, missing }
}

/**
 * Switches this device's host on for a restored band (`workspace.restored`): repair or fresh copy, found it there, hand the audio
 * over. `onStatus` gets each audio file as it goes up.
 */
export async function switchOnRestoredBand(workspaceId: string, mode: RestoredBandMode, onStatus: (uploaded: number) => void): Promise<SwitchOnResult> {
  const workspaces = useWorkspaceStore.getState()
  const profiles = useActiveProfileStore.getState()
  const founderId = profiles.byWorkspace[workspaceId]
  if (!founderId) return { ok: false, error: 'no-profile' }

  let bandId = workspaceId
  let accessCode: string | undefined
  if (mode === 'repair') {
    const access = (await getWorkspaceDb(workspaceId).get('workspace:access').catch(() => null)) as { code?: unknown } | null
    if (typeof access?.code !== 'string') return { ok: false, error: 'no-band-code' }
    accessCode = access.code
    await dropHostList(getWorkspaceDb(workspaceId) as unknown as PouchDB.Database)
  } else {
    bandId = await copyToNewBand(workspaceId)
    workspaces.moveRestoredWorkspace(workspaceId, bandId)
    profiles.setActive(bandId, founderId)
    await new PouchDB(localDbName(workspaceId), LOCAL_DB_OPTIONS).destroy()
  }

  const hostError = await startOwnHost()
  if (hostError) return { ok: false, error: hostError }
  const url = getHostUrl()
  if (!url) return { ok: false, error: 'not paired' }
  if (!(await useWorkspaceStore.getState().connectRestoredWorkspace(bandId, url, founderId, accessCode))) return { ok: false, error: 'not founded' }

  return handOverRestoredAudio(bandId, onStatus)
}

/** Hands a restored band's audio to its host, then marks the band as an ordinary one (`finishRestoredWorkspace`). */
export async function handOverRestoredAudio(workspaceId: string, onStatus: (uploaded: number) => void): Promise<SwitchOnResult> {
  const result = await uploadBandAudio(workspaceId, onStatus)
  useWorkspaceStore.getState().finishRestoredWorkspace(workspaceId)
  return { ok: true, ...result }
}
