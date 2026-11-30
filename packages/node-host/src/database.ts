/**
 * The host's own access to its databases (#964 cleanup): the built-in database host's `HostDatabases`, called in this
 * process - no HTTP, no login, no port. The process that holds the files is the host admin, so the band's validators do
 * not apply here, exactly as they never applied to the host admin. The functions keep the shapes the callers grew up with:
 * a missing document is null, a write conflict on `putDoc` is let go (the next heartbeat wins), the retrying writes read
 * again on a conflict.
 */

import type { BandDocument, BandDocumentPort, SyncDatabase } from 'sync-host'
import type { HostDatabases, SecurityDoc } from 'sync-host/database-host'

export type { HostDatabases } from 'sync-host/database-host'

export interface DatabaseDoc {
  _id: string
  _rev?: string
  [field: string]: unknown
}

const status = (err: unknown): number | undefined => (err as { status?: number } | null)?.status

async function open(databases: HostDatabases, db: string): Promise<SyncDatabase> {
  const found = await databases.open(db)
  if (!found) throw Object.assign(new Error(`Database ${db} does not exist`), { status: 404 })
  return found
}

/** Every database on this host (`GET /workspaces` - which bands this host has). */
export function listDbs(databases: HostDatabases): Promise<string[]> {
  return databases.list()
}

/** Creates the database if it does not exist yet; an existing one is fine. */
export async function ensureDb(databases: HostDatabases, db: string): Promise<void> {
  await databases.create(db)
}

/** Deletes the database - a no-op (not an error) if it's already gone. Irreversible: see
 * workspaceProvisioning.ts's `deprovisionWorkspace`, the only caller. */
export async function deleteDb(databases: HostDatabases, db: string): Promise<void> {
  await databases.destroy(db)
}

/**
 * A band's access rules. Every login of a band gets in by its roles (`member`, `admin` for a band admin), so `names` stays
 * empty and adding or removing a member never touches this again after the band is founded. A database admin is not
 * exempt from the band's validators the way the host is - the roster validator checks `userCtx.roles` itself.
 */
export type DatabaseSecurityDoc = SecurityDoc & { members: { names: string[]; roles: string[] } }

/** Restricts the database to the given members (#12 - each band's database is locked to its own logins). */
export async function putSecurity(databases: HostDatabases, db: string, securityDoc: DatabaseSecurityDoc): Promise<void> {
  await open(databases, db)
  await databases.setSecurity(db, securityDoc)
}

/** `startkey`/`endkey` scope the read to an id-prefix range (several document kinds share one band database, #49). */
export async function allDocs<T>(databases: HostDatabases, db: string, options: { startkey?: string; endkey?: string } = {}): Promise<T[]> {
  const result = await (await open(databases, db)).allDocs({ include_docs: true, ...options })
  return result.rows.flatMap((row) => ('doc' in row && row.doc ? [row.doc as T] : []))
}

export async function getDoc<T extends DatabaseDoc>(databases: HostDatabases, db: string, id: string): Promise<T | null> {
  try {
    return (await (await open(databases, db)).get(id)) as unknown as T
  } catch (err) {
    if (status(err) === 404) return null
    throw err
  }
}

/** Writes the document. A conflict means another writer was first; the next heartbeat re-reads and wins. */
export async function putDoc(databases: HostDatabases, db: string, doc: DatabaseDoc): Promise<void> {
  try {
    await (await open(databases, db)).put(doc)
  } catch (err) {
    if (status(err) !== 409) throw err
  }
}

/** Read, build, write - on a conflict read again and build again (up to 5 times). Unlike `putDoc`, a conflict is never let
 * go: for a document nobody writes again, a swallowed conflict would look written and never be. `build` gets the current
 * document (`null` if there is none) and returns the whole document to write. */
export async function putDocWithRetry<T extends DatabaseDoc>(databases: HostDatabases, db: string, id: string, build: (existing: T | null) => T): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const existing = await getDoc<T>(databases, db, id)
    try {
      await (await open(databases, db)).put(build(existing))
      return
    } catch (err) {
      if (status(err) !== 409 || attempt === 5) throw err
    }
  }
}

/**
 * The documents of one band as sync-host's band rules read and write them (`BandDocumentPort`, #964): read, change, write - on a
 * write conflict read again and change again (up to 5 times). `change` returning undefined writes nothing; `_deleted: true` deletes.
 */
export function bandDocumentPort(databases: HostDatabases, db: string): BandDocumentPort {
  return {
    get: (id) => getDoc<DatabaseDoc>(databases, db, id) as Promise<BandDocument | null>,
    async update(id, change) {
      for (let attempt = 1; ; attempt++) {
        const next = change((await getDoc<DatabaseDoc>(databases, db, id)) as BandDocument | null)
        if (!next) return
        try {
          await (await open(databases, db)).put(next as DatabaseDoc)
          return
        } catch (err) {
          if (status(err) === 404 && next._deleted) return
          if (status(err) !== 409 || attempt === 5) throw err
        }
      }
    },
    list: (prefix) => allDocs<BandDocument>(databases, db, { startkey: prefix, endkey: `${prefix}￰` }),
  }
}

/**
 * Deletes `id` unless `refuse(existing)` names a reason not to. The check and the delete use the same revision: on a write
 * conflict it reads again and checks again (up to 5 times), so a concurrent change is never ignored the way `putDoc` ignores
 * one. Returns 'deleted', 'missing' (no such doc) or the reason.
 */
export async function deleteDocUnless<T extends DatabaseDoc, R extends string>(
  databases: HostDatabases,
  db: string,
  id: string,
  refuse: (existing: T) => R | null,
): Promise<'deleted' | 'missing' | R> {
  for (let attempt = 1; ; attempt++) {
    const existing = await getDoc<T>(databases, db, id)
    if (!existing) return 'missing'
    const reason = refuse(existing)
    if (reason !== null) return reason
    try {
      await (await open(databases, db)).remove(id, existing._rev ?? '')
      return 'deleted'
    } catch (err) {
      if (status(err) === 404) return 'missing'
      if (status(err) !== 409 || attempt === 5) throw err
    }
  }
}

/**
 * Waits for the next change after `since`, at most `timeoutMs`: answers at once when something changed already, otherwise on
 * the first change or when the time is up (then `changed: false`).
 */
export async function waitForChange(databases: HostDatabases, db: string, since: string, timeoutMs: number): Promise<{ lastSeq: string; changed: boolean; ids: string[] }> {
  const store = await open(databases, db)
  const seq = (value: string): string | number => (/^\d+$/.test(value) ? Number(value) : value)
  const read = async () => {
    const result = await store.changes({ since: seq(since) })
    return { lastSeq: String(result.last_seq), changed: result.results.length > 0, ids: result.results.map((r) => r.id) }
  }
  const now = await read()
  if (now.changed) return now
  await new Promise<void>((resolve) => {
    const feed = store.changes({ since: seq(now.lastSeq), live: true })
    const done = () => {
      clearTimeout(timer)
      feed.cancel()
      resolve()
    }
    const timer = setTimeout(done, timeoutMs)
    feed.on('change', done)
    feed.on('error', done)
  })
  const after = await read()
  return after.changed ? after : { ...after, lastSeq: now.lastSeq }
}
