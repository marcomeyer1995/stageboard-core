import { useEffect } from 'react'
import { dailyDue, fileNamePart, snapshotFileName, writeBandBackup, type BackupAudio } from './workspaceSnapshot'
import { buildWorkspaceSnapshot } from './workspaceSnapshot'
import { audioFromDeviceOrHost } from './bandBackupDevice'
import { cacheKey, getCached } from './audioCache'
import { backupFolderReady, isNativeApp, saveFile } from './native'
import { useAutoBackupStore } from '../store/useAutoBackupStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

/** Who wrote the file - the automatic backups of a band are told apart from files saved by hand by it (and only they are pruned). */
const AUTO = 'Auto'

/** The end of a band's automatic backup files: `…_StageBoard-Backup_<Band>_Auto.zip`. */
export function autoBackupSuffix(bandName: string, workspaceId: string): string {
  return `_StageBoard-Backup_${fileNamePart(bandName) || workspaceId}_${AUTO}.zip`
}

/**
 * Writes every band this device holds into the chosen folder now (#363): the band ZIP, the same as "Download backup". Audio comes
 * from this device's cache, for the active band also from its host; what neither has is left out and named - a backup without
 * one track beats none. Never throws: the outcome is in the store.
 */
export async function runAutoBackup(now: () => Date = () => new Date()): Promise<void> {
  const store = useAutoBackupStore.getState()
  if (store.running || !store.folder) return
  const startedAt = now().toISOString()
  store.setRunning(true)
  try {
    if (!(await backupFolderReady(store.folder.uri))) throw new Error('folder')
    const { workspaces, activeWorkspaceId } = useWorkspaceStore.getState()
    const missing: string[] = []
    for (const band of workspaces) {
      const snapshot = await buildWorkspaceSnapshot(band.id, { bandName: band.name, exportedBy: AUTO })
      const getAudio = band.id === activeWorkspaceId ? audioFromDeviceOrHost : (audio: BackupAudio) => getCached(cacheKey(audio.variantId, audio.trackId, audio.fileRev))
      await saveFile(
        snapshotFileName(snapshot),
        'application/zip',
        async (sink) => {
          const skipped = await writeBandBackup(snapshot, getAudio, sink, undefined, { skipMissing: true })
          missing.push(...skipped.map((audio) => audio.name))
        },
        { folder: store.folder.uri, pruneSuffix: autoBackupSuffix(band.name, band.id), keep: store.keep },
      )
    }
    useAutoBackupStore.getState().recordRun({ lastRunAt: startedAt, lastSuccessAt: startedAt, lastError: null, missingAudio: missing })
  } catch (error) {
    useAutoBackupStore.getState().recordRun({ lastRunAt: startedAt, lastError: error instanceof Error ? error.message : String(error) })
  } finally {
    useAutoBackupStore.getState().setRunning(false)
  }
}

/** Is the daily backup due now - and may it run (never while a song plays: CPU and disk belong to the show)? */
export function autoBackupDue(now: Date): boolean {
  const { folder, enabled, dailyAt, lastRunAt, running } = useAutoBackupStore.getState()
  if (!folder || !enabled || running) return false
  if (useShowStateStore.getState().state.playbackStatus === 'playing') return false
  return dailyDue(dailyAt, lastRunAt, now)
}

/** Checks once a minute whether the daily backup is due (App.tsx) - in the Android app only. */
export function useAutoBackupScheduler(): void {
  useEffect(() => {
    if (!isNativeApp()) return
    const check = () => {
      if (autoBackupDue(new Date())) void runAutoBackup()
    }
    check()
    const timer = setInterval(check, 60_000)
    return () => clearInterval(timer)
  }, [])
}
