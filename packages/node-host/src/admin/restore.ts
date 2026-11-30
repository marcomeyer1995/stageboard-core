import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { HostDatabases } from '../database.js'
import type { AdminContext } from './index.js'

/**
 * Host command: restores databases from a backup generation (#363; backupWriter.ts writes them, deletedBand.ts keeps a deleted
 * band the same way).
 *
 *   npm run backup:restore -w node-host -- <generation-dir> <db|--all> [--force]
 *
 * Creates the database if needed, puts its access rules back and writes every document with its stored revisions (and their
 * history), so devices that still have the band replicate against it as if nothing happened. Refuses to write into a database
 * that already has documents unless `--force` is given (merging revision trees then is what the database does, but it should be
 * a deliberate step). Backing tracks etc.: unpack `data.tar.gz` next to the old data folder (docs/03).
 */
interface Dump {
  db: string
  security?: Record<string, unknown>
  docs: Array<{ _id: string } & Record<string, unknown>>
}

export async function restoreDump(databases: HostDatabases, dump: Dump, force: boolean): Promise<number> {
  const created = await databases.create(dump.db)
  const store = await databases.open(dump.db)
  if (!store) throw new Error(`Could not create ${dump.db}`)
  if (created === 'exists' && !force) {
    const count = (await store.info()).doc_count
    if (count > 0) throw new Error(`${dump.db} already has ${count} documents - add --force to merge`)
  }
  // Without the access rules nobody can read the restored band - never carry on silently.
  if (dump.security && Object.keys(dump.security).length > 0) await databases.setSecurity(dump.db, dump.security)
  // Design documents last, as a restore through a band's validators needs it - kept so the order never matters.
  const ordered = [...dump.docs.filter((d) => !d._id.startsWith('_design/')), ...dump.docs.filter((d) => d._id.startsWith('_design/'))]
  const rejected: string[] = []
  for (let i = 0; i < ordered.length; i += 200) {
    const results = await store.bulkDocs(ordered.slice(i, i + 200) as never[], { new_edits: false })
    for (const result of results) if ('error' in result && result.error) rejected.push(`${result.id}: ${String(result.error)}`)
  }
  if (rejected.length > 0) throw new Error(`${dump.db}: ${rejected.length} documents rejected - ${rejected.slice(0, 3).join('; ')}`)
  return ordered.length
}

export async function restore(args: string[], { database, print }: AdminContext): Promise<number> {
  const [generation, which] = args.filter((arg) => arg !== '--force')
  const force = args.includes('--force')
  if (!generation || !which) {
    print('Aufruf: npm run backup:restore -w node-host -- <Generation> <Datenbank|--all> [--force]')
    return 1
  }
  const dir = join(generation, 'databases')
  const files = which === '--all' ? (await readdir(dir)).filter((f) => f.endsWith('.json')) : [`${which}.json`]
  for (const file of files) {
    const dump = JSON.parse(await readFile(join(dir, file), 'utf8')) as Dump
    const docs = await restoreDump(database, dump, force)
    print(`Wiederhergestellt: ${dump.db} (${docs} Dokumente)`)
  }
  return 0
}
