import { seal, unseal, type SealedPart } from './sealed.js'

/**
 * A backup holds the whole band database (#1125): every document kind, the ones added later included. Two exceptions:
 *
 * - SEALED: what makes the band the band - its access doc (`workspace`: band code, name), the logins (`account`), the PIN
 *   verifiers (`anchor`) and the host roster (`hosts`). Readable in a file the band code would be no barrier, and restored into
 *   another band they would overwrite its code and its logins. They go into the file encrypted with the band code (`sealed`,
 *   #1126) and are only read when a band is set up again from the file - never by a restore into an existing band.
 * - NOT_BACKED_UP: a moment's state that would be wrong after a restore (a running job, a running alignment, a show's protection).
 */
export const SEALED_KINDS = new Set(['workspace', 'account', 'anchor', 'hosts'])
export const NOT_BACKED_UP = new Set(['async-jobs', 'alignment-session', 'show-protection'])

/** The kind of a document from its `${kind}:` id - null for design and other unprefixed documents. */
export function kindOf(id: string): string | null {
  const match = /^([a-z][a-z0-9-]*):/.exec(id)
  return match ? match[1]! : null
}

const SNAPSHOT_VERSION = 1

/** The part of a PouchDB database a backup reads and writes - the app's and the Host's alike. */
export interface SnapshotDb {
  allDocs(options?: { include_docs?: boolean; attachments?: boolean }): Promise<{ rows: Array<{ id: string; value: { rev: string }; doc?: unknown }> }>
  bulkDocs(docs: unknown[]): Promise<unknown>
}

export interface SnapshotDoc {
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
  /** Documents by kind (`songs`, `stage-setups`, …). */
  collections: Partial<Record<string, SnapshotDoc[]>>
  /** The SEALED_KINDS documents, encrypted with the band code (#1126) - absent when this device knew no band code. */
  sealed?: SealedPart
}

/** A backup of another band (#1127): restoring it here would mix two bands, so it is refused. */
export class WrongBandError extends Error {
  constructor(readonly bandName: string | undefined) {
    super(`The backup belongs to another band${bandName ? ` (${bandName})` : ''}`)
    this.name = 'WrongBandError'
  }
}

/** Reads the band's whole database (all kinds but NOT_BACKED_UP), attachments included (base64 -
 * PouchDB's `binary: false` default), so a single file is a complete, restorable dump. The SEALED_KINDS documents go into
 * `sealed`, encrypted with the band's own code from its access doc - every member holds it (it replicates), so any device can
 * write a file the band can be set up again from. Every kind shares one physical database (see workspaceDb.ts), told apart by
 * the `${kind}:` id prefix. */
export async function buildSnapshot(db: SnapshotDb, workspaceId: string, about: { bandName?: string; exportedBy?: string } = {}): Promise<WorkspaceSnapshot> {
  const collections: WorkspaceSnapshot['collections'] = {}
  const sealedDocs: SnapshotDoc[] = []

  const result = await db.allDocs({ include_docs: true, attachments: true })
  for (const row of result.rows) {
    const kind = kindOf(row.id)
    if (!kind || NOT_BACKED_UP.has(kind) || !row.doc) continue
    if (SEALED_KINDS.has(kind)) sealedDocs.push(row.doc as SnapshotDoc)
    else (collections[kind] ??= []).push(row.doc as SnapshotDoc)
  }
  const code = sealedDocs.find((doc) => doc._id === 'workspace:access')?.code
  const sealed = typeof code === 'string' && code ? await seal(sealedDocs, code) : undefined

  return {
    version: SNAPSHOT_VERSION,
    workspaceId,
    exportedAt: new Date().toISOString(),
    ...(about.bandName ? { bandName: about.bandName } : {}),
    ...(about.exportedBy ? { exportedBy: about.exportedBy } : {}),
    collections,
    ...(sealed ? { sealed } : {}),
  }
}

/**
 * The sealed documents of a backup (#1126), opened with the band code - `WrongBandCodeError` for a wrong code, an empty list for
 * a file without a sealed part. Only documents of the SEALED_KINDS are taken from it.
 */
export async function openSealed(snapshot: WorkspaceSnapshot, code: string): Promise<SnapshotDoc[]> {
  if (!snapshot.sealed) return []
  const docs = await unseal(snapshot.sealed, code)
  return docs.filter((doc): doc is SnapshotDoc => {
    if (typeof doc !== 'object' || doc === null) return false
    const id = (doc as { _id?: unknown })._id
    if (typeof id !== 'string') return false
    const kind = kindOf(id)
    return kind !== null && SEALED_KINDS.has(kind)
  })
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
export async function restoreSnapshot(
  db: SnapshotDb,
  snapshot: WorkspaceSnapshot,
  /** Opened sealed documents (#1126) - only when the band is set up again from this file, never into an existing band. */
  sealedDocs: readonly SnapshotDoc[] = [],
): Promise<void> {
  const existing = await db.allDocs()
  const revById = new Map(existing.rows.map((row) => [row.id, row.value.rev]))
  const write = async (kind: string, docs: readonly SnapshotDoc[]) => {
    const prepared = docs.map((doc) => {
      // Its own id when it carries the kind (documents the Host writes may have no `id` field).
      const cdbId = doc._id.startsWith(`${kind}:`) ? doc._id : `${kind}:${doc.id as string}`
      const currentRev = revById.get(cdbId)
      const withoutMeta: Partial<SnapshotDoc> = { ...doc }
      delete withoutMeta._rev
      return currentRev
        ? { ...withoutMeta, _id: cdbId, _rev: currentRev }
        : { ...withoutMeta, _id: cdbId }
    })
    await db.bulkDocs(prepared)
  }

  for (const [kind, docs] of Object.entries(snapshot.collections)) {
    if (!docs || docs.length === 0 || kindOf(`${kind}:`) !== kind || NOT_BACKED_UP.has(kind) || SEALED_KINDS.has(kind)) continue
    await write(kind, docs)
  }
  for (const kind of SEALED_KINDS) {
    const docs = sealedDocs.filter((doc) => kindOf(doc._id) === kind)
    if (docs.length > 0) await write(kind, docs)
  }
}
