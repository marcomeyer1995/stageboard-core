import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { fileNamePart, parseWorkspaceSnapshot, type WorkspaceSnapshot } from './snapshot.js'

/** Where a backup goes, one piece at a time: a file being saved on the device, a file on the Host's disk. */
export type FileSink = (chunk: Uint8Array) => Promise<void>

/**
 * The band backup as one file (#1097, Marco 2026-12-09: "a backup is worth nothing if I can't
 * restore everything from it"): a ZIP with the band's data (`band.json`, the snapshot) and every
 * track and stem the variants name - under readable names, so the ZIP is an export too (Marco:
 * unzip, double-click, it plays): `Audio/<Song>/<Variant> - <Track>.opus`. Which file is which track
 * is in `band.json` (`audioFiles`), restoring reads it from there. The audio is stored as it is - Opus
 * doesn't shrink further - the data compressed. Written and read piece by piece: a band with its
 * tracks is hundreds of MB, more than a tablet's WebView should hold at once. Announcements are not
 * in it: the host speaks them again from the text.
 */

export const BAND_JSON = 'band.json'
const AUDIO_DIR = 'Audio'
/** How much of a track is read and handed on at a time. */
const READ_STEP_BYTES = 1024 * 1024

export interface BackupAudio {
  variantId: string
  trackId: string
  fileRev?: number
  /** For messages: song title and the track's label. */
  name: string
  /** Where it lies in the ZIP. */
  path: string
}

/** The file ending a player knows the format by. Our tracks are Ogg Opus; older uploads keep theirs. */
const EXTENSIONS: Record<string, string> = {
  'audio/ogg': 'opus',
  'audio/opus': 'opus',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/mp4': 'm4a',
  'audio/aac': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
}

function extensionOf(mimeType: unknown): string {
  const type = typeof mimeType === 'string' ? mimeType.split(';')[0]!.trim().toLowerCase() : ''
  return EXTENSIONS[type] ?? 'opus'
}

interface TrackDoc {
  id?: unknown
  fileRev?: unknown
  label?: unknown
  kind?: unknown
  mimeType?: unknown
}

/** Every audio file the snapshot's variants name - tracks and stems alike -, each with its own readable path. */
export function backupAudioList(snapshot: WorkspaceSnapshot): BackupAudio[] {
  const titles = new Map((snapshot.collections.songs ?? []).map((song) => [song.id, typeof song.title === 'string' ? song.title : '']))
  const taken = new Set<string>()
  const unique = (base: string, extension: string) => {
    let path = `${base}.${extension}`
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${base} (${n}).${extension}`
    taken.add(path.toLowerCase())
    return path
  }
  return (snapshot.collections['song-variants'] ?? []).flatMap((variant) => {
    if (typeof variant.id !== 'string') return []
    const tracks = Array.isArray(variant.tracks) ? (variant.tracks as TrackDoc[]) : []
    const title = titles.get(variant.songId) ?? ''
    const variantLabel = typeof variant.label === 'string' ? variant.label : ''
    const folder = fileNamePart(title) || variant.id
    return tracks.flatMap((track) => {
      if (typeof track.id !== 'string') return []
      const label = typeof track.label === 'string' ? track.label : track.id
      const file = fileNamePart([variantLabel, label].filter(Boolean).join(' - ') + (track.kind === 'stem' ? ' (Stem)' : '')) || track.id
      return [
        {
          variantId: variant.id as string,
          trackId: track.id,
          ...(typeof track.fileRev === 'number' ? { fileRev: track.fileRev } : {}),
          name: [title, label].filter(Boolean).join(' – '),
          path: unique(`${AUDIO_DIR}/${folder}/${file}`, extensionOf(track.mimeType)),
        },
      ]
    })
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
 * without a track is not one. An automatic backup (`skipMissing`) writes on without it instead and
 * returns what is missing - a backup without one track beats none (#363). `onProgress(done, total)`
 * after each audio file.
 */
export async function writeBandBackup(
  snapshot: WorkspaceSnapshot,
  getAudio: (audio: BackupAudio) => Promise<Blob | null>,
  sink: FileSink,
  onProgress: (done: number, total: number) => void = () => undefined,
  options: { skipMissing?: boolean } = {},
): Promise<BackupAudio[]> {
  const skipped: BackupAudio[] = []
  const audio = backupAudioList(snapshot)
  const withFiles: WorkspaceSnapshot = { ...snapshot, audioFiles: audio.map(({ path, variantId, trackId }) => ({ path, variantId, trackId })) }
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
  data.push(new TextEncoder().encode(JSON.stringify(withFiles, null, 2)), true)
  await flush()

  for (const [index, entry] of audio.entries()) {
    const blob = await getAudio(entry)
    if (!blob && options.skipMissing) {
      skipped.push(entry)
      onProgress(index + 1, audio.length)
      continue
    }
    if (!blob) {
      // Name every missing file, not only the first: the person fixes them in one go.
      const missing = [entry]
      for (const rest of audio.slice(index + 1)) if (!(await getAudio(rest))) missing.push(rest)
      zip.terminate()
      throw new MissingAudioError(missing)
    }
    const file = new ZipPassThrough(entry.path)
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
  return skipped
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

  let files: Map<string, { variantId: string; trackId: string }> | null = null
  const handleReady = async () => {
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure))
    for (let next = ready.shift(); next; next = ready.shift()) {
      if (next.name === BAND_JSON) {
        const snapshot = parseWorkspaceSnapshot(await next.data.text())
        files = new Map((snapshot.audioFiles ?? []).map((f) => [f.path, { variantId: f.variantId, trackId: f.trackId }]))
        await onData(snapshot)
        continue
      }
      if (!files) throw new Error('Backup-Datei: Audio vor den Band-Daten.')
      // Anything the list doesn't name (a file someone added to the ZIP) is left alone.
      const ids = files.get(next.name)
      if (ids) await onAudio(ids.variantId, ids.trackId, next.data)
    }
  }

  for (let at = 0; at < file.size; at += READ_STEP_BYTES) {
    unzip.push(new Uint8Array(await file.slice(at, at + READ_STEP_BYTES).arrayBuffer()), at + READ_STEP_BYTES >= file.size)
    await handleReady()
  }
  if (!files) throw new Error('Backup-Datei enthält keine Band-Daten.')
}
