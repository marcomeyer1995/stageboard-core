import { getWorkspaceDb } from './workspaceDb'

/** Every workspace-scoped collection worth restoring. Deliberately excludes 'meta' (show
 * state + plugin health): both are live runtime state, not content a musician would want
 * to "restore" - a stale show position or heartbeat doesn't mean anything after import. */
const SNAPSHOT_COLLECTIONS = [
  'songs',
  'song-variants',
  'setlists',
  'dashboards',
  'designs',
  'profiles',
  'plugins',
  'showlog',
] as const

const SNAPSHOT_VERSION = 1

interface SnapshotDoc {
  _id: string
  _rev: string
  [key: string]: unknown
}

export interface WorkspaceSnapshot {
  version: number
  workspaceId: string
  exportedAt: string
  /** Who wrote it from which band (#1097) - for the person looking at the file, not read on restore. */
  bandName?: string
  exportedBy?: string
  /** Which file of a backup ZIP is which track (#1097): the files carry readable names, this maps them back. */
  audioFiles?: { path: string; variantId: string; trackId: string }[]
  collections: Partial<Record<(typeof SNAPSHOT_COLLECTIONS)[number], SnapshotDoc[]>>
}

/** Reads every snapshot-eligible collection for a workspace, attachments included (base64 -
 * PouchDB's `binary: false` default), so a single JSON file is a complete, restorable dump.
 * All collections now share one physical database (see workspaceDb.ts) - each kind's slice
 * is just an `_all_docs` id-prefix range query, the same scoping workspaceCollection.ts uses. */
export async function buildWorkspaceSnapshot(workspaceId: string, about: { bandName?: string; exportedBy?: string } = {}): Promise<WorkspaceSnapshot> {
  const db = getWorkspaceDb(workspaceId)
  const collections: WorkspaceSnapshot['collections'] = {}

  for (const kind of SNAPSHOT_COLLECTIONS) {
    const result = await db.allDocs({
      include_docs: true,
      attachments: true,
      startkey: `${kind}:`,
      endkey: `${kind}:￰`,
    })
    collections[kind] = result.rows
      .map((row) => row.doc)
      .filter((doc): doc is SnapshotDoc => doc !== undefined)
  }

  return {
    version: SNAPSHOT_VERSION,
    workspaceId,
    exportedAt: new Date().toISOString(),
    ...(about.bandName ? { bandName: about.bandName } : {}),
    ...(about.exportedBy ? { exportedBy: about.exportedBy } : {}),
    collections,
  }
}

/** A name part safe on every file system: letters (umlauts too), digits, space and . , ( ) & ' + ! _ - stay. */
export function fileNamePart(text: string): string {
  return text
    .replace(/[^\p{L}\p{N} .,()&'+!_-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .trim()
    .replace(/^[-.]+|[-.]+$/g, '')
}

/**
 * The file's name (#1097, Marco 2026-12-09): when, in this device's time - first, so the files sort
 * by it -, then band and who saved it: `2026-12-09_18-52_StageBoard-Backup_Abadschen_Marco.zip`. The band's id where it has no name.
 */
export function snapshotFileName(snapshot: Pick<WorkspaceSnapshot, 'workspaceId' | 'exportedAt' | 'bandName' | 'exportedBy'>): string {
  const at = new Date(snapshot.exportedAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}_${pad(at.getHours())}-${pad(at.getMinutes())}`
  const band = fileNamePart(snapshot.bandName ?? '') || snapshot.workspaceId
  const member = fileNamePart(snapshot.exportedBy ?? '')
  return [stamp, 'StageBoard-Backup', band, ...(member ? [member] : [])].join('_') + '.zip'
}

/** Parses and shape-checks an uploaded file before anything touches PouchDB - a malformed
 * or foreign-version file should fail loudly here, not half-write into the local database. */
export function parseWorkspaceSnapshot(raw: string): WorkspaceSnapshot {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('Datei ist kein gültiges JSON.')
  }

  if (typeof data !== 'object' || data === null) {
    throw new Error('Ungültige Backup-Datei.')
  }
  const snapshot = data as Partial<WorkspaceSnapshot>
  if (snapshot.version !== SNAPSHOT_VERSION) {
    throw new Error(`Nicht unterstützte Backup-Version: ${String(snapshot.version)}`)
  }
  if (typeof snapshot.collections !== 'object' || snapshot.collections === null) {
    throw new Error('Backup-Datei enthält keine Daten.')
  }

  return snapshot as WorkspaceSnapshot
}

/**
 * Bulk-writes a parsed snapshot back into the given workspace. Every document is matched
 * against whatever already exists locally by id and re-stamped with its current `_rev` (or
 * left new) instead of carrying over the exported `_rev` - that exported revision almost
 * certainly doesn't exist in the target database (a different workspace, or the same one
 * after further edits), and PouchDB rejects a `_rev` it doesn't recognize as a conflict.
 *
 * The target `_id` is rebuilt as `${kind}:${doc.id}` rather than trusting the snapshot's own
 * stored `_id` - `doc.id` is the plain application-level field, unprefixed both before and
 * after the per-collection-database consolidation, so this restores correctly regardless of
 * whether the backup file predates that change.
 */
export async function restoreWorkspaceSnapshot(
  snapshot: WorkspaceSnapshot,
  workspaceId: string,
): Promise<void> {
  const db = getWorkspaceDb(workspaceId)
  const existing = await db.allDocs()
  const revById = new Map(existing.rows.map((row) => [row.id, row.value.rev]))

  for (const kind of SNAPSHOT_COLLECTIONS) {
    const docs = snapshot.collections[kind]
    if (!docs || docs.length === 0) continue

    const prepared = docs.map((doc) => {
      const cdbId = `${kind}:${doc.id as string}`
      const currentRev = revById.get(cdbId)
      const withoutMeta: Partial<SnapshotDoc> = { ...doc }
      delete withoutMeta._rev
      return currentRev
        ? { ...withoutMeta, _id: cdbId, _rev: currentRev }
        : { ...withoutMeta, _id: cdbId }
    })

    await db.bulkDocs(prepared)
  }
}
