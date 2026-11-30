import PouchDB from 'pouchdb-core'
import MemoryAdapter from 'pouchdb-adapter-memory'
import { createDatabaseHost, type Catalog } from 'sync-host/database-host'

PouchDB.plugin(MemoryAdapter)

let instance = 0

/** A database host in memory, as the built-in one but without files: `databases` for the host's own code, `handle` for what a
 * device sends to `/db`. Each call is a fresh, empty host. The host admin is `admin` / `secret`. */
export function memoryDatabaseHost(options: { longpollMaxMs?: number } = {}) {
  const prefix = `mem-${process.pid}-${++instance}-`
  const names = new Set<string>()
  const catalog: Catalog = { list: async () => [...names], add: async (name) => void names.add(name), remove: async (name) => void names.delete(name) }
  const handle = createDatabaseHost({
    storage: (name) => new PouchDB(`${prefix}${name}`, { adapter: 'memory' }),
    catalog,
    admin: { user: 'admin', password: 'secret' },
    ...(options.longpollMaxMs ? { longpollMaxMs: options.longpollMaxMs } : {}),
  })
  return { handle, databases: handle.databases, close: () => handle.close() }
}
