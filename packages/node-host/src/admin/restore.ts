import { existsSync, openAsBlob } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { backupAudioList, openSealed, readBandBackup, restoreSnapshot, type SnapshotDb, type WorkspaceSnapshot } from 'sync-host/band-backup'
import { trackKey, workspaceDbName } from 'sync-host'
import { audioStorageDir, pathOf } from '../audioStore.js'
import { putSecurity, type HostDatabases } from '../database.js'
import { laptopBandDocuments } from '../workspaceProvisioning.js'
import type { AdminContext } from './index.js'

/**
 * Host command: sets a band up again on this Host from its band ZIP (#363, Marco 2026-12-10: one format - the file the app's
 * "Download backup" writes, the Host's own backups and the copy of a deleted band are the same ZIP).
 *
 *   npm run backup:restore -w node-host -- <band.zip> <band code> [--force]
 *
 * Like "Repair" in the app (#1126): the band keeps its id and band code, its logins and PIN verifiers come out of the sealed part
 * (the band code opens it), the access rules are written as at a founding, and every audio file lands in the Host's audio folder.
 * Devices that still have the band connect as before. Refuses a band this Host already holds with documents unless `--force`
 * is given - then the file's state is written over the band's.
 */
export async function restoreBandZip(databases: HostDatabases, file: string, code: string, force: boolean, audioDir: string = audioStorageDir()): Promise<{ workspaceId: string; name: string | undefined; docs: number; audio: number }> {
  let snapshot: WorkspaceSnapshot | null = null
  let docs = 0
  let audio = 0
  let revs = new Map<string, number | undefined>()
  await readBandBackup(
    await openAsBlob(file),
    async (data) => {
      // The code first: a wrong one must leave the Host untouched.
      const sealedDocs = await openSealed(data, code)
      if (sealedDocs.length === 0) throw new Error('This backup holds no sealed part - it cannot set a band up (made before #1126)')
      const db = workspaceDbName(data.workspaceId)
      const created = await databases.create(db)
      const store = await databases.open(db)
      if (!store) throw new Error(`Could not create ${db}`)
      if (created === 'exists' && !force) {
        const count = (await store.info()).doc_count
        if (count > 0) throw new Error(`${db} already has ${count} documents - add --force to write the backup over it`)
      }
      // Without the access rules nobody can read the restored band - as at a founding (workspaceProvisioning.ts).
      await putSecurity(databases, db, { admins: { names: [], roles: ['admin'] }, members: { names: [], roles: ['member', 'admin'] } })
      await laptopBandDocuments(databases).writeRules(data.workspaceId)
      await restoreSnapshot(store as unknown as SnapshotDb, data, sealedDocs)
      snapshot = data
      docs = Object.values(data.collections).reduce((sum, list) => sum + (list?.length ?? 0), 0) + sealedDocs.length
      revs = new Map(backupAudioList(data).map((entry) => [`${entry.variantId}:${entry.trackId}`, entry.fileRev]))
    },
    async (variantId, trackId, data) => {
      const path = pathOf(audioDir, trackKey(variantId, trackId, revs.get(`${variantId}:${trackId}`)))
      if (!path) return
      if (!existsSync(dirname(path))) await mkdir(dirname(path), { recursive: true })
      await writeFile(path, new Uint8Array(await data.arrayBuffer()))
      audio++
    },
  )
  const restored = snapshot as WorkspaceSnapshot | null
  if (!restored) throw new Error('The backup holds no band data')
  return { workspaceId: restored.workspaceId, name: restored.bandName, docs, audio }
}

export async function restore(args: string[], { database, print }: AdminContext): Promise<number> {
  const [file, code] = args.filter((arg) => arg !== '--force')
  const force = args.includes('--force')
  if (!file || !code) {
    print('Aufruf: npm run backup:restore -w node-host -- <Band-ZIP> <Bandcode> [--force]')
    return 1
  }
  const result = await restoreBandZip(database, file, code, force)
  print(`Wiederhergestellt: ${result.name ?? result.workspaceId} (${result.docs} Dokumente, ${result.audio} Audiodateien)`)
  return 0
}
