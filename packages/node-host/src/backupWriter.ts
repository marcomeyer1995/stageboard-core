import { execFile } from 'node:child_process'
import { chmod, mkdir, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { HostDatabases } from './database.js'

const run = promisify(execFile)

/**
 * Writes one backup generation (#363) - in the host process, reading its databases directly (#964 cleanup; it used to be
 * `scripts/backup.mjs`, a second process asking the database over a local port). A generation `<target>/stageboard-YYYY-MM-DD_HHMM/`:
 * - `databases/<db>.json`: every document of every StageBoard database with its revision history and attachments, deleted ones
 *   as tombstones, so a restore (admin/restore.ts) keeps the revisions;
 * - `data.tar.gz`: the data folder (backing tracks, active band, plugins, app, Android signing key);
 * - `certs.tar.gz`: the host's TLS certificates;
 * - `manifest.json`: what is in it, with document counts and sizes.
 * Keeps the newest `keep` generations and deletes older ones - only folders it made itself (`stageboard-…` with a manifest).
 *
 * Confidential: a generation holds the signing key, the TLS private key and every account's password hash - keep the medium
 * like a key ring. Written owner-only (0700 / 0600).
 */
export interface GenerationOptions {
  target: string
  keep: number
  dataDir: string
  certsDir: string
  /** For a NAS over SSH: rsync copies the data folder itself, so the generation holds no data archive. */
  skipData?: boolean
  /** The NAS runner stages on the host's own disk on purpose. */
  allowSameDisk?: boolean
  now?: () => Date
}

export interface GenerationResult {
  generation: string
  totalBytes: number
  databases: number
  removedGenerations: number
}

export interface DatabaseDump {
  db: string
  security: unknown
  docs: unknown[]
}

/** Every document of one database with revision history and attachments. */
export async function dumpDb(databases: HostDatabases, db: string): Promise<DatabaseDump> {
  const store = await databases.open(db)
  if (!store) throw new Error(`Database ${db} does not exist`)
  // The changes feed, not allDocs: it also lists deleted documents, whose tombstones must come back on a restore - otherwise a
  // device with an old copy would bring a deleted entry back.
  // Every leaf revision by its id: a tombstone is only readable by its revision, and a conflicting revision comes along too.
  const changes = await store.changes({ style: 'all_docs' })
  const leaves = changes.results.flatMap((r) => r.changes.map(({ rev }) => ({ id: r.id, rev })))
  const docs: unknown[] = []
  for (let i = 0; i < leaves.length; i += 200) {
    const result = await store.bulkGet({ docs: leaves.slice(i, i + 200), revs: true, attachments: true })
    for (const entry of result.results) {
      for (const doc of entry.docs) {
        if ('ok' in doc) docs.push(doc.ok)
        else throw new Error(`Could not read ${db}/${entry.id}: ${JSON.stringify(doc.error)}`)
      }
    }
  }
  return { db, security: await databases.security(db).catch(() => ({})), docs }
}

async function tarGz(sourceDir: string, file: string): Promise<number> {
  if (!existsSync(sourceDir)) throw new Error(`Folder to back up is missing: ${sourceDir}`)
  // The folder itself may be a link - on the Host `certs` in the deploy worktree points at the dev checkout's certs (found
  // 2026-10-09: the archive held only the link, no key). Pack what it points to, under the folder's own name.
  const real = await realpath(sourceDir)
  await run('tar', ['-czf', file, '-C', dirname(real), `--transform=s,^${basename(real)},${basename(sourceDir)},`, basename(real)], { maxBuffer: 16 * 1024 * 1024 })
  await chmod(file, 0o600)
  return (await stat(file)).size
}

async function pruneGenerations(target: string, keep: number): Promise<string[]> {
  const generations = (await readdir(target)).filter((name) => /^stageboard-\d{4}-\d{2}-\d{2}_\d{4}$/.test(name) && existsSync(join(target, name, 'manifest.json'))).sort()
  const old = generations.slice(0, Math.max(0, generations.length - keep))
  for (const name of old) await rm(join(target, name), { recursive: true, force: true })
  return old
}

export async function writeGeneration(databases: HostDatabases, options: GenerationOptions): Promise<GenerationResult> {
  const { target, dataDir, certsDir } = options
  const startedAt = (options.now ?? (() => new Date()))()
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error(`Ziel nicht da (nicht eingesteckt oder nicht eingehängt): ${target}`)
  // A target inside the data folder would archive itself and sit on the same disk anyway - the second medium is the point.
  if (resolve(target).startsWith(resolve(dataDir) + '/')) throw new Error(`Backup target lies inside the data folder ${dataDir} - choose a folder on the second medium`)
  // Same filesystem as the data: an unmounted disk whose mount point still exists would silently fill the system disk and look
  // green - and it is no second medium anyway. A separate ZFS dataset is its own filesystem and passes.
  if (!options.allowSameDisk && existsSync(dataDir) && statSync(target).dev === statSync(dataDir).dev) {
    throw new Error(`Ziel liegt auf derselben Platte wie die Daten (${dataDir}) - nicht eingehängt? Ein zweites Medium wählen`)
  }
  const stamp = startedAt.toISOString().slice(0, 16).replace('T', '_').replace(':', '')
  const dir = join(target, `stageboard-${stamp}`)
  await mkdir(join(dir, 'databases'), { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)

  const written: { db: string; docs: number; bytes: number }[] = []
  for (const db of (await databases.list()).filter((name) => name.startsWith('stageboard-'))) {
    const dump = await dumpDb(databases, db)
    const file = join(dir, 'databases', `${db}.json`)
    await writeFile(file, JSON.stringify(dump), { mode: 0o600 })
    written.push({ db, docs: dump.docs.length, bytes: (await stat(file)).size })
  }
  const dataBytes = options.skipData ? 0 : await tarGz(dataDir, join(dir, 'data.tar.gz'))
  const certsBytes = existsSync(certsDir) ? await tarGz(certsDir, join(dir, 'certs.tar.gz')) : 0

  const manifest = {
    createdAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    databases: written,
    data: options.skipData ? { source: dataDir, copiedAs: 'data/ (rsync)' } : { source: dataDir, bytes: dataBytes },
    certs: { source: certsDir, bytes: certsBytes },
  }
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 })
  const removed = await pruneGenerations(target, options.keep)
  return {
    generation: basename(dir),
    totalBytes: written.reduce((sum, d) => sum + d.bytes, 0) + dataBytes + certsBytes,
    databases: written.length,
    removedGenerations: removed.length,
  }
}
