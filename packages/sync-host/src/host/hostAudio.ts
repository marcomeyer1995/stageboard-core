import { parseTrackKey, trackKey } from './trackSync.js'

/**
 * Where a host keeps track files, by key (`variant:track@rev`, `trackKey`): a folder on a laptop. The tablet keeps the same files, under the same
 * rules, in its native server (LocalHostPlugin.java), which answers `/audio` itself - a track never crosses the app's bridge there (#781).
 */
export interface TrackFiles {
  listKeys(): Promise<string[]>
  get(key: string): Promise<Uint8Array | null>
  set(key: string, data: Uint8Array): Promise<void>
  remove(key: string): Promise<void>
}

/** The audio a host serves and takes - on every host the same rules (#932). */
export interface HostAudioStore {
  /** The track's newest revision held, or null. */
  get(variantId: string, trackId: string): Promise<Uint8Array | null>
  /** An upload or a job's result: kept under the revision the band's song list names for the track (if any); every older file of the track goes. */
  put(variantId: string, trackId: string, data: Uint8Array): Promise<void>
  /** A file whose revision is known (the backup's audio sync fetched it for that revision); every other file of the track goes. */
  putAt(variantId: string, trackId: string, rev: number | undefined, data: Uint8Array): Promise<void>
  remove(variantId: string, trackId: string): Promise<void>
  /** Every track held, as keys - what a holder is compared with (`planTrackSync`). */
  heldKeys(): Promise<string[]>
}

/**
 * The audio of a host (#954, #932): one file per track and revision, the newest revision wins, a new file replaces every older one of the track.
 * On a laptop the files are its audio folder; the tablet's native server follows the same rules in Java (#781). Separate from any app's playback
 * cache: a device evicts from its cache what its sync mode does not want, a host never loses a file it serves that way. An upload arrives without
 * a revision: the host takes it from the band's song list when that names one, else keeps it under the plain key until it does.
 */
export function createHostAudio(deps: {
  files: TrackFiles
  /** The file revision the band's song list names for the track, if any. A throw means "cannot tell". */
  revisionOf: (variantId: string, trackId: string) => Promise<number | undefined>
}): HostAudioStore {
  /** Every key held for this track, whatever revision. */
  const keysOf = async (variantId: string, trackId: string) =>
    (await deps.files.listKeys()).filter((key) => {
      const held = parseTrackKey(key)
      return held.variantId === variantId && held.trackId === trackId
    })

  const putAt = async (variantId: string, trackId: string, rev: number | undefined, data: Uint8Array) => {
    const key = trackKey(variantId, trackId, rev)
    await deps.files.set(key, data)
    for (const old of await keysOf(variantId, trackId)) if (old !== key) await deps.files.remove(old)
  }

  return {
    async get(variantId, trackId) {
      const newest = (await keysOf(variantId, trackId)).sort((a, b) => (parseTrackKey(b).fileRev ?? 0) - (parseTrackKey(a).fileRev ?? 0))[0]
      return newest ? deps.files.get(newest) : null
    },
    async put(variantId, trackId, data) {
      await putAt(variantId, trackId, await deps.revisionOf(variantId, trackId).catch(() => undefined), data)
    },
    putAt,
    async remove(variantId, trackId) {
      for (const key of await keysOf(variantId, trackId)) await deps.files.remove(key)
    },
    heldKeys: () => deps.files.listKeys(),
  }
}
