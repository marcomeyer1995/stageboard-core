import { fetchTrack, uploadTrack } from './audioClient'
import { cacheKey, getCached, setCached } from './audioCache'
import { readBandBackup, writeBandBackup, type BackupAudio } from './bandBackup'
import { saveFile } from './native'
import { buildWorkspaceSnapshot, restoreWorkspaceSnapshot, snapshotFileName, WrongBandError, type WorkspaceSnapshot } from './workspaceSnapshot'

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
  return saveFile(snapshotFileName(snapshot), 'application/zip', (sink) => writeBandBackup(snapshot, audioFromDeviceOrHost, sink, onProgress))
}

export interface RestoreResult {
  audio: number
  /** Audio files the host did not take (not reachable) - on this device they are. */
  notOnHost: number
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
      const variants = (snapshot?.collections['song-variants'] ?? []) as { id?: unknown; tracks?: { id?: unknown; fileRev?: unknown; mimeType?: unknown }[] }[]
      const track = variants.find((v) => v.id === variantId)?.tracks?.find((t) => t.id === trackId)
      const typed = typeof track?.mimeType === 'string' ? new Blob([data], { type: track.mimeType }) : data
      const fileRev = typeof track?.fileRev === 'number' ? track.fileRev : undefined
      await setCached(cacheKey(variantId, trackId, fileRev), typed)
      if ((await uploadTrack(variantId, trackId, typed)).status !== 'ok') result.notOnHost++
      result.audio++
      onAudio(result.audio)
    },
  )
  return result
}
