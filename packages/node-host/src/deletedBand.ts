import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HostDatabases } from './database.js'
import { workspaceDbName } from 'sync-host'

/**
 * Keeps a band that is about to be deleted (#362: a deleted band stays recoverable). The built-in database host destroys a
 * deleted database for good, so every delete writes a copy first - all documents and
 * the access rules - in the format of a backup generation (backupWriter.ts), so `npm run backup:restore` brings the band
 * back. Without revision history (the current documents only). The copy holds logins and the access code: owner only.
 * Returns the file, or null when there is no such database (nothing to keep).
 */
export async function saveDeletedBand(config: HostDatabases, workspaceId: string, stateDir: string, now: () => Date = () => new Date()): Promise<string | null> {
  const db = workspaceDbName(workspaceId)
  const store = await config.open(db)
  if (!store) return null
  const all = await store.allDocs({ include_docs: true, attachments: true })
  const docs = all.rows.flatMap((row) => ('doc' in row && row.doc ? [row.doc] : []))
  const security = await config.security(db).catch(() => ({}))

  const stamp = now().toISOString().slice(0, 16).replace('T', '_').replace(':', '')
  const generation = join(stateDir, 'deleted-bands', `${db}-${stamp}`)
  const dir = join(generation, 'databases')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, `${db}.json`)
  writeFileSync(file, JSON.stringify({ db, security, docs }), { mode: 0o600 })
  return file
}
