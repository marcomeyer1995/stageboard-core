import { execFile } from 'node:child_process'
import { existsSync, openAsBlob, statSync } from 'node:fs'
import { chmod, mkdir, open, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { buildSnapshot, snapshotFileName, writeBandBackup, type BackupAudio, type SnapshotDb } from 'sync-host/band-backup'
import { trackKey, workspaceDbName } from 'sync-host'
import { pathOf } from './audioStore.js'
import type { HostDatabases } from './database.js'

const run = promisify(execFile)

/**
 * Writes one backup generation (#363) - in the format every device writes (Marco, 2026-12-10: one format, and it always holds
 * everything): the band ZIP (sync-host `band-backup`), one per band this Host serves, with its data, its sealed part and every audio
 * file. A generation `<target>/stageboard-YYYY-MM-DD_HHMM/`:
 * - `<date>_StageBoard-Backup_<Band>_Host.zip` per band - restored in the app on any device, or on the Host (admin/restore.ts);
 * - `host.tar.gz`: what is no band's - the TLS certificates, the app signing key and the Host's small state files;
 * - `manifest.json`: what is in it, and the audio files a band names that are not on the Host.
 * Keeps the newest `keep` generations and deletes older ones - only folders it made itself (`stageboard-…` with a manifest).
 *
 * Confidential: `host.tar.gz` holds the signing key and the TLS private key - keep the medium like a key ring. Written owner-only
 * (0700 / 0600). The bands' logins are sealed with each band's code.
 */
export interface GenerationOptions {
  target: string
  keep: number
  dataDir: string
  certsDir: string
  /** The Host's audio folder (`AUDIO_STORAGE_DIR`). */
  audioDir: string
  /** The NAS runner stages on the host's own disk on purpose. */
  allowSameDisk?: boolean
  now?: () => Date
}

export interface GenerationResult {
  generation: string
  totalBytes: number
  bands: number
  /** Audio files a band names that are not on the Host - the backup is written without them. */
  missingAudio: string[]
  removedGenerations: number
}

/** The Host's own files of the data folder - small, and not rebuilt by anything (the app download, add-ons, audio are). */
const HOST_FILES = ['android', 'host-code.txt', 'active-workspace.json', 'deleted-workspaces.json', 'backup-targets.json', 'backup-ssh']

/** An audio file as the Host holds it: with its revision in the name, or the older name without one. */
async function hostAudio(audioDir: string, audio: BackupAudio): Promise<Blob | null> {
  for (const key of [trackKey(audio.variantId, audio.trackId, audio.fileRev), trackKey(audio.variantId, audio.trackId)]) {
    const file = pathOf(audioDir, key)
    if (file && existsSync(file)) return openAsBlob(file)
  }
  return null
}

/**
 * One band as a band ZIP in `folder` - the same file the app's "Download backup" writes. Its path, size and the audio files that
 * were not on the Host; null when the Host holds no such band.
 */
export async function writeBandZip(
  databases: HostDatabases,
  workspaceId: string,
  folder: string,
  audioDir: string,
  now: Date = new Date(),
): Promise<{ file: string; bytes: number; missing: string[] } | null> {
  const store = await databases.open(workspaceDbName(workspaceId))
  if (!store) return null
  const access = (await store.get('workspace:access').catch(() => null)) as { name?: unknown } | null
  const bandName = typeof access?.name === 'string' && access.name ? access.name : undefined
  const snapshot = { ...(await buildSnapshot(store as unknown as SnapshotDb, workspaceId, { bandName, exportedBy: 'Host' })), exportedAt: now.toISOString() }
  const file = join(folder, snapshotFileName(snapshot))
  const missing: string[] = []
  const handle = await open(file, 'w', 0o600)
  try {
    await writeBandBackup(
      snapshot,
      async (audio) => {
        const blob = await hostAudio(audioDir, audio)
        if (!blob) missing.push(audio.name)
        return blob
      },
      async (chunk) => {
        await handle.write(chunk)
      },
      () => undefined,
      { skipMissing: true },
    )
  } finally {
    await handle.close()
  }
  return { file, bytes: (await stat(file)).size, missing }
}

/** The Host's own files and its certificates as one archive - only what is there. */
async function hostArchive(dataDir: string, certsDir: string, file: string): Promise<number> {
  const args = ['-czf', file]
  const inData = HOST_FILES.filter((name) => existsSync(join(dataDir, name)))
  if (inData.length > 0) args.push('-C', dataDir, ...inData)
  if (existsSync(certsDir)) {
    // The folder itself may be a link - on the Host `certs` in the deploy worktree points at the dev checkout's certs (found
    // 2026-10-09: the archive held only the link, no key). Pack what it points to, under the name `certs`.
    const real = await realpath(certsDir)
    args.push('-C', dirname(real), `--transform=s,^${basename(real)},certs,`, basename(real))
  }
  await run('tar', args, { maxBuffer: 16 * 1024 * 1024 })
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
  const { target, dataDir, certsDir, audioDir } = options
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
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)

  const bands: { workspaceId: string; file: string; bytes: number; missingAudio: string[] }[] = []
  for (const db of (await databases.list()).filter((name) => name.startsWith('stageboard-'))) {
    const workspaceId = db.slice('stageboard-'.length)
    const written = await writeBandZip(databases, workspaceId, dir, audioDir, startedAt)
    if (written) bands.push({ workspaceId, file: basename(written.file), bytes: written.bytes, missingAudio: written.missing })
  }
  const hostBytes = await hostArchive(dataDir, certsDir, join(dir, 'host.tar.gz'))

  const manifest = { createdAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), bands, host: { file: 'host.tar.gz', bytes: hostBytes } }
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 })
  const removed = await pruneGenerations(target, options.keep)
  return {
    generation: basename(dir),
    totalBytes: bands.reduce((sum, band) => sum + band.bytes, 0) + hostBytes,
    bands: bands.length,
    missingAudio: bands.flatMap((band) => band.missingAudio),
    removedGenerations: removed.length,
  }
}
