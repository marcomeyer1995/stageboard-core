import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import PouchDB from 'pouchdb-core'
import LevelAdapter from 'pouchdb-adapter-leveldb'
import { createDatabaseHost, type Catalog, type DatabaseHostRequest, type HostDatabases } from 'sync-host/database-host'
import type { SyncResponse } from 'sync-host'

PouchDB.plugin(LevelAdapter)

/**
 * The built-in database host (docs/25, Host step 1, 2026-11-07): sync-host's database host in this process, its databases in
 * LevelDB files. Only this one process opens the files. The devices reach it through `/db` (`handle`), the host's own code
 * through `databases` - both in the same process, no port of its own (#964 cleanup). The command-line tools (PIN reset,
 * delete a band, restore) ask the running host through its admin routes.
 */
export interface BuiltinDatabase {
  /** What devices reach through `/db`, answered in this process. */
  handle: (request: DatabaseHostRequest) => Promise<SyncResponse>
  /** The host's own access, without a login. */
  databases: HostDatabases
  close: () => Promise<void>
}

/** The list of databases, kept as a small JSON file beside them - written whole, then renamed. */
function fileCatalog(path: string): Catalog {
  let cache: Set<string> | null = null
  const load = async () => {
    if (!cache) {
      try {
        cache = new Set(JSON.parse(await readFile(path, 'utf8')) as string[])
      } catch {
        cache = new Set()
      }
    }
    return cache
  }
  const save = async (names: Set<string>) => {
    await writeFile(`${path}.tmp`, JSON.stringify([...names].sort(), null, 2))
    await rename(`${path}.tmp`, path)
  }
  return {
    list: async () => [...(await load())],
    add: async (name) => {
      const names = await load()
      names.add(name)
      await save(names)
    },
    remove: async (name) => {
      const names = await load()
      names.delete(name)
      await save(names)
    },
  }
}

export async function startBuiltinDatabase(options: { dataDir: string; user: string; password: string; storage?: { auto_compaction?: boolean; revs_limit?: number } }): Promise<BuiltinDatabase> {
  const dbDir = join(options.dataDir, 'db')
  await mkdir(dbDir, { recursive: true })
  const handler = createDatabaseHost({
    // Stored with PouchDB's defaults. A bounded history (revs_limit 50 + auto_compaction) was tried for a soak run and REVERTED: under
    // replication it makes PouchDB throw 'Unable to resolve latest revision' from inside a callback, which kills the whole process
    // (reproduced on the host within 10 minutes at 8x speed, docs/25 #962).
    storage: (name) => new PouchDB(join(dbDir, encodeURIComponent(name)), { adapter: 'leveldb', ...(options.storage ?? {}) }),
    catalog: fileCatalog(join(options.dataDir, 'databases.json')),
    admin: { user: options.user, password: options.password },
  })
  return { handle: handler, databases: handler.databases, close: () => handler.close() }
}
