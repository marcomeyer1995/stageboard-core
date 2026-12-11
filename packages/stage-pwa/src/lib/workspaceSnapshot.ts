import { buildSnapshot, restoreSnapshot, type SnapshotDb, type SnapshotDoc, type WorkspaceSnapshot } from 'sync-host/band-backup'
import { getWorkspaceDb } from './workspaceDb'

export * from 'sync-host/band-backup'

/** The band's backup data from this device's copy of the band (sync-host's band-backup: the format, the same on the Host). */
export function buildWorkspaceSnapshot(workspaceId: string, about: { bandName?: string; exportedBy?: string } = {}): Promise<WorkspaceSnapshot> {
  return buildSnapshot(getWorkspaceDb(workspaceId) as unknown as SnapshotDb, workspaceId, about)
}

/** Writes a backup's data into this device's copy of the band - `sealedDocs` only when the band is set up again from the file. */
export function restoreWorkspaceSnapshot(snapshot: WorkspaceSnapshot, workspaceId: string, sealedDocs: readonly SnapshotDoc[] = []): Promise<void> {
  return restoreSnapshot(getWorkspaceDb(workspaceId) as unknown as SnapshotDb, snapshot, sealedDocs)
}
