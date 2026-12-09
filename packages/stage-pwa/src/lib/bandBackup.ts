import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { FileSink } from './native'
import { parseWorkspaceSnapshot, type WorkspaceSnapshot } from './workspaceSnapshot'

/**
 * The band backup as one file (#1097, Marco 2026-12-09: "a backup is worth nothing if I can't
 * restore everything from it"): a ZIP with the band's data (`band.json`, the snapshot) and every
 * track and stem the variants name (`audio/<variant>/<track>`). The audio is stored as it is - Opus
 * doesn't shrink further - the data compressed. Written and read piece by piece: a band with its
 * tracks is hundreds of MB, more than a tablet's WebView should hold at once. Announcements are not
 * in it: the host speaks them again from the text.
 */

export const BAND_JSON = 'band.json'
const AUDIO_DIR = 'audio/'
/** How much of a track is read and handed on at a time. */
const READ_STEP_BYTES = 1024 * 1024

export interface BackupAudio {
  variantId: string
  trackId: string
  fileRev?: number
  /** For messages: song title and the track's label. */
  name: string
}

export function audioPath(variantId: string, trackId: string): string {
  return `${AUDIO_DIR}${encodeURIComponent(variantId)}/${encodeURIComponent(trackId)}`
}

function parseAudioPath(path: string): { variantId: string; trackId: string } | null {
  if (!path.startsWith(AUDIO_DIR)) return null
  const [variant, track, ...rest] = path.slice(AUDIO_DIR.length).split('/')
  if (!variant || !track || rest.length > 0) return null
  return { variantId: decodeURIComponent(variant), trackId: decodeURIComponent(track) }
}

/** Every audio file the snapshot's variants name - tracks and stems alike. */
export function backupAudioList(snapshot: WorkspaceSnapshot): BackupAudio[] {
  const titles = new Map((snapshot.collections.songs ?? []).map((song) => [song.id, typeof song.title === 'string' ? song.title : '']))
  return (snapshot.collections['song-variants'] ?? []).flatMap((variant) => {
    const tracks = Array.isArray(variant.tracks) ? (variant.tracks as { id?: unknown; fileRev?: unknown; label?: unknown }[]) : []
    const title = titles.get(variant.songId) ?? ''
    return tracks.flatMap((track) =>
      typeof track.id === 'string' && typeof variant.id === 'string'
        ? [{ variantId: variant.id, trackId: track.id, ...(typeof track.fileRev === 'number' ? { fileRev: track.fileRev } : {}), name: [title, track.label].filter(Boolean).join(' – ') }]
        : [],
    )
  })
}

/** An audio file the backup could not get (not on this device, host not reachable). */
export class MissingAudioError extends Error {
  constructor(readonly missing: BackupAudio[]) {
    super(`missing audio: ${missing.map((a) => a.name).join(', ')}`)
  }
}

/**
 * Writes the backup into `sink`. `getAudio` gives a file from this device or the host, null if
 * neither has it - then the backup stops with MissingAudioError before writing on: a backup
 * without a track is not one. `onProgress(done, total)` after each audio file.
 */
export async function writeBandBackup(
  snapshot: WorkspaceSnapshot,
  getAudio: (audio: BackupAudio) => Promise<Blob | null>,
  sink: FileSink,
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<void> {
  const audio = backupAudioList(snapshot)
  let written: Promise<void> = Promise.resolve()
  let failure: unknown = null
  let finished!: () => void
  const done = new Promise<void>((resolve) => (finished = resolve))
  const zip = new Zip((error, data, final) => {
    if (error) failure = error
    else if (data.length > 0) written = written.then(() => sink(data))
    if (error || final) finished()
  })
  const flush = async () => {
    await written
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure))
  }

  const data = new ZipDeflate(BAND_JSON, { level: 6 })
  zip.add(data)
  data.push(new TextEncoder().encode(JSON.stringify(snapshot, null, 2)), true)
  await flush()

  for (const [index, entry] of audio.entries()) {
    const blob = await getAudio(entry)
    if (!blob) {
      // Name every missing file, not only the first: the person fixes them in one go.
      const missing = [entry]
      for (const rest of audio.slice(index + 1)) if (!(await getAudio(rest))) missing.push(rest)
      zip.terminate()
      throw new MissingAudioError(missing)
    }
    const file = new ZipPassThrough(audioPath(entry.variantId, entry.trackId))
    zip.add(file)
    if (blob.size === 0) file.push(new Uint8Array(0), true)
    for (let at = 0; at < blob.size; at += READ_STEP_BYTES) {
      file.push(new Uint8Array(await blob.slice(at, at + READ_STEP_BYTES).arrayBuffer()), at + READ_STEP_BYTES >= blob.size)
      // Wait for the sink before reading on: only one step of a track is held at a time.
      await flush()
    }
    onProgress(index + 1, audio.length)
  }
  zip.end()
  await done
  await flush()
}

/**
 * Reads a backup: a ZIP from writeBandBackup, or an older JSON file (data only). `onData` gets the
 * band's data first, `onAudio` then each audio file in turn (awaited before reading on).
 */
export async function readBandBackup(
  file: Blob,
  onData: (snapshot: WorkspaceSnapshot) => Promise<void>,
  onAudio: (variantId: string, trackId: string, data: Blob) => Promise<void>,
): Promise<void> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    await onData(parseWorkspaceSnapshot(await file.text()))
    return
  }

  const ready: { name: string; data: Blob }[] = []
  let failure: unknown = null
  const unzip = new Unzip((entry) => {
    const parts: Uint8Array[] = []
    entry.ondata = (error, chunk, final) => {
      if (error) {
        failure = error
        return
      }
      parts.push(chunk.slice())
      if (final) ready.push({ name: entry.name, data: new Blob(parts) })
    }
    entry.start()
  })
  unzip.register(UnzipInflate)

  let sawData = false
  const handleReady = async () => {
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure))
    for (let next = ready.shift(); next; next = ready.shift()) {
      if (next.name === BAND_JSON) {
        sawData = true
        await onData(parseWorkspaceSnapshot(await next.data.text()))
        continue
      }
      const ids = parseAudioPath(next.name)
      if (!ids) continue
      if (!sawData) throw new Error('Backup-Datei: Audio vor den Band-Daten.')
      await onAudio(ids.variantId, ids.trackId, next.data)
    }
  }

  for (let at = 0; at < file.size; at += READ_STEP_BYTES) {
    unzip.push(new Uint8Array(await file.slice(at, at + READ_STEP_BYTES).arrayBuffer()), at + READ_STEP_BYTES >= file.size)
    await handleReady()
  }
  if (!sawData) throw new Error('Backup-Datei enthält keine Band-Daten.')
}
