import { fetchTrack, uploadTrack } from './audioClient'
import { cacheKey, getCached, setCached } from './audioCache'
import { readBandBackup, writeBandBackup, type BackupAudio } from './workspaceSnapshot'
import { saveFile } from './native'
import { buildWorkspaceSnapshot, openSealed, restoreWorkspaceSnapshot, snapshotFileName, WrongBandError, type WorkspaceSnapshot } from './workspaceSnapshot'

/**
 * The band backup on this device (#1097): the data from its own database, each audio file from its
 * cache or else from the host. Restoring puts the data into the band and every audio file back on
 * the host and into this device's cache.
 */

/** This device's copy if it has that revision, otherwise the host's. */
export async function audioFromDeviceOrHost(audio: BackupAudio): Promise<Blob | null> {
  return (await getCached(cacheKey(audio.variantId, audio.trackId, audio.fileRev))) ?? (await fetchTrack(audio.variantId, audio.trackId))
}

/** Writes and saves the backup. False when the person cancelled "Save as". */
export async function saveBandBackup(
  workspaceId: string,
  about: { bandName?: string; exportedBy?: string },
  onProgress: (done: number, total: number) => void,
): Promise<boolean> {
  const snapshot = await buildWorkspaceSnapshot(workspaceId, about)
  return saveFile(snapshotFileName(snapshot), 'application/zip', async (sink) => {
    await writeBandBackup(snapshot, audioFromDeviceOrHost, sink, onProgress)
  })
}

export interface RestoreResult {
  audio: number
  /** Audio files the host did not take (not reachable) - on this device they are. */
  notOnHost: number
}

/** A track of the backup into this device's cache, typed and keyed as the band's variant says - the blob as cached. */
async function cacheTrack(snapshot: WorkspaceSnapshot | null, variantId: string, trackId: string, data: Blob): Promise<Blob> {
  const variants = (snapshot?.collections['song-variants'] ?? []) as { id?: unknown; tracks?: { id?: unknown; fileRev?: unknown; mimeType?: unknown }[] }[]
  const track = variants.find((v) => v.id === variantId)?.tracks?.find((t) => t.id === trackId)
  const typed = typeof track?.mimeType === 'string' ? new Blob([data], { type: track.mimeType }) : data
  const fileRev = typeof track?.fileRev === 'number' ? track.fileRev : undefined
  await setCached(cacheKey(variantId, trackId, fileRev), typed)
  return typed
}

/** Restores a backup file (ZIP, or an older data-only JSON) into the band - only a backup of this band
 * (`WrongBandError` before anything is written otherwise). */
export async function restoreBandBackup(file: Blob, workspaceId: string, onAudio: (done: number) => void): Promise<RestoreResult> {
  let snapshot: WorkspaceSnapshot | null = null
  const result: RestoreResult = { audio: 0, notOnHost: 0 }
  await readBandBackup(
    file,
    async (data) => {
      if (data.workspaceId !== workspaceId) throw new WrongBandError(data.bandName)
      snapshot = data
      await restoreWorkspaceSnapshot(data, workspaceId)
    },
    async (variantId, trackId, data) => {
      const typed = await cacheTrack(snapshot, variantId, trackId, data)
      if ((await uploadTrack(variantId, trackId, typed)).status !== 'ok') result.notOnHost++
      result.audio++
      onAudio(result.audio)
    },
  )
  return result
}

/** Stops reading a backup once its band data is in (`readBackupHead`). */
class HeadRead extends Error {}

/** The band data of a backup file, without its audio - band.json is the ZIP's first entry, so this reads only the start. */
export async function readBackupHead(file: Blob): Promise<WorkspaceSnapshot> {
  let head: WorkspaceSnapshot | null = null
  try {
    await readBandBackup(
      file,
      async (data) => {
        head = data
        throw new HeadRead()
      },
      async () => {},
    )
  } catch (err) {
    if (!(err instanceof HeadRead)) throw err
  }
  if (!head) throw new Error('Backup-Datei enthält keine Band-Daten.')
  return head
}

/** This backup was written before backups carried the band code, logins and PINs (#1126) - it cannot set up the band. */
export class NotSealedError extends Error {
  constructor() {
    super('This backup cannot set up the band')
    this.name = 'NotSealedError'
  }
}

/**
 * Sets a band up again from a backup file on this device (#1126): its data, the sealed band code, logins and PINs (opened with
 * `code` - `WrongBandCodeError` before anything is written when it does not fit), and every audio file into this device's cache.
 * No host: the band lives on this device until a host is switched on for it, which decides between repairing the band and a fresh
 * copy. The caller adds the band to this device's list once this resolves.
 */
export async function restoreBandFromScratch(file: Blob, code: string, onAudio: (done: number) => void): Promise<{ workspaceId: string; name: string; audio: number }> {
  let band: { workspaceId: string; name: string } | null = null
  let snapshot: WorkspaceSnapshot | null = null
  let audio = 0
  await readBandBackup(
    file,
    async (data) => {
      if (!data.sealed) throw new NotSealedError()
      const sealed = await openSealed(data, code)
      const access = sealed.find((doc) => doc._id === 'workspace:access')
      const name = typeof access?.name === 'string' && access.name ? access.name : (data.bandName ?? data.workspaceId)
      await restoreWorkspaceSnapshot(data, data.workspaceId, sealed)
      snapshot = data
      band = { workspaceId: data.workspaceId, name }
    },
    async (variantId, trackId, data) => {
      await cacheTrack(snapshot, variantId, trackId, data)
      audio++
      onAudio(audio)
    },
  )
  if (!band) throw new Error('Backup-Datei enthält keine Band-Daten.')
  return { ...(band as { workspaceId: string; name: string }), audio }
}
