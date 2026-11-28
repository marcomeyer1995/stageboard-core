import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHostAudio, parseTrackKey, trackKey, type HostAudioStore, type TrackFiles } from 'sync-host'
import { dirname, join } from 'node:path'

/**
 * Where song-variant audio track binaries live now (see #30): a plain directory tree on
 * the Host's own disk, not a PouchDB attachment. Every tablet used to receive every
 * byte of every band's audio catalog through the `song-variants` live sync stream whether it
 * wanted it or not - that's the "PouchDB Bloat" problem #30 exists to fix. the database itself was
 * considered (it already has dormant attachment helpers in database.ts) and rejected: the database
 * stores attachments inline in the same file as the database, so compaction - which it needs
 * periodically - rewrites every attachment byte along with it. That's a real bottleneck at
 * the catalog sizes #30 is worried about ("10 GB catalog"), and the one benefit the database would
 * have bought (automatic replication to a future second Host) is for a feature
 * (docs/01 §2.3 Touring-tier HA) that doesn't exist yet.
 */
/** Read fresh on every call, not cached at module scope - tests point this at a fresh temp
 * dir per run by setting the env var before calling into this module. */
export function audioStorageDir(): string {
  return process.env.AUDIO_STORAGE_DIR ?? './data/audio'
}

/** Same charset randomId() (stage-pwa) and the legacy fixed slugs (e.g. 'backing-track',
 * 'default-prompter') produce - both become path segments below, so this is the
 * path-traversal guard: reject anything that isn't safely just a filename component. */
const SAFE_ID = /^[a-zA-Z0-9-]+$/

export function isSafeAudioId(id: string): boolean {
  return SAFE_ID.test(id)
}

/** A file name in a variant's folder: the track id, with the revision after an `@` when it has one (`trk1@3`). */
const FILE_NAME = /^([a-zA-Z0-9-]+)(?:@([1-9][0-9]{0,8}))?$/

/** The file of a key, or null when the key is not a safe one (never a path outside the folder). */
export function pathOf(dir: string, key: string): string | null {
  const { variantId, trackId, fileRev } = parseTrackKey(key)
  // Only a key that reads back exactly (`v:t` or `v:t@<n>`): a broken revision is not quietly dropped.
  if (!isSafeAudioId(variantId) || !isSafeAudioId(trackId) || trackKey(variantId, trackId, fileRev) !== key) return null
  return join(dir, variantId, fileRev ? `${trackId}@${fileRev}` : trackId)
}

/**
 * The laptop's audio folder as the files of a host's audio (`sync-host` `createHostAudio`, #932): one file per track and revision,
 * `<variant>/<track>@<rev>` (or `<variant>/<track>` without one) - the same keys the app's cache keeps, so the revision of a file is in its name,
 * not in a marker next to it.
 */
export function nodeTrackFiles(dir: () => string = audioStorageDir): TrackFiles {
  return {
    async listKeys() {
      const root = dir()
      const keys: string[] = []
      for (const variantId of await readdir(root).catch(() => [] as string[])) {
        if (!isSafeAudioId(variantId)) continue
        for (const name of await readdir(join(root, variantId)).catch(() => [] as string[])) {
          const match = FILE_NAME.exec(name)
          if (match) keys.push(trackKey(variantId, match[1]!, match[2] ? Number(match[2]) : undefined))
        }
      }
      return keys
    },
    async get(key) {
      const path = pathOf(dir(), key)
      if (!path) return null
      try {
        return new Uint8Array(await readFile(path))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw err
      }
    },
    async set(key, data) {
      const path = pathOf(dir(), key)
      if (!path) throw new Error('Invalid variantId or trackId')
      await mkdir(dirname(path), { recursive: true })
      // Written next to it first: a reader never sees half a file (`.part` is no track name, so a listing skips it).
      const staged = `${path}.part`
      await writeFile(staged, data)
      await rename(staged, path)
    },
    async remove(key) {
      const path = pathOf(dir(), key)
      if (path) await rm(path, { force: true })
    },
  }
}

/**
 * Before #932 a mirrored file kept its revision in a marker next to it (`<track>.rev`). Once, at start: the file takes the revision into its
 * name and the marker goes; an empty marker (no revision) just goes. Returns how many files were renamed. Safe to run again.
 */
export async function migrateRevMarkers(dir: string = audioStorageDir()): Promise<number> {
  let renamed = 0
  for (const variantId of await readdir(dir).catch(() => [] as string[])) {
    if (!isSafeAudioId(variantId)) continue
    for (const name of await readdir(join(dir, variantId)).catch(() => [] as string[])) {
      if (!name.endsWith('.rev')) continue
      const trackId = name.slice(0, -'.rev'.length)
      const marker = join(dir, variantId, name)
      if (!isSafeAudioId(trackId)) continue
      const rev = Number((await readFile(marker, 'utf8').catch(() => '')).trim())
      const plain = join(dir, variantId, trackId)
      if (Number.isInteger(rev) && rev > 0) {
        const there = await stat(plain).catch(() => null)
        if (there?.isFile()) {
          await rename(plain, join(dir, variantId, `${trackId}@${rev}`))
          renamed++
        }
      }
      await rm(marker, { force: true })
    }
  }
  return renamed
}

/** The file revision the band's song list names - set by index.ts (the database of the band this host serves). */
let revisionLookup: (variantId: string, trackId: string) => Promise<number | undefined> = async () => undefined
export function setAudioRevisionLookup(lookup: typeof revisionLookup): void {
  revisionLookup = lookup
}

let shared: HostAudioStore | null = null
/** This host's audio: uploads, the background jobs, the backup's audio sync and `GET /audio` all go through it. */
export function nodeHostAudio(): HostAudioStore {
  shared ??= createHostAudio({ files: nodeTrackFiles(), revisionOf: (variantId, trackId) => revisionLookup(variantId, trackId) })
  return shared
}
