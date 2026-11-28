import { createHostAudio as createSharedHostAudio, type HostAudioStore, type TrackFiles } from 'sync-host'
import type { AudioStorageBackend } from '../lib/audioStorageBackend'

export type { HostAudioStore }

/**
 * The audio a tablet host serves and takes (#781, #954): **its own playback cache**, the store this device plays from - not a second one. The
 * rules (revision in the key, the newest wins, a new file replaces the older ones) are every host's (`sync-host` `createHostAudio`, #932); this
 * only puts the app's cache under them.
 */
export function tabletTrackFiles(backend: AudioStorageBackend): TrackFiles {
  return {
    listKeys: () => backend.listKeys(),
    async get(key) {
      const blob = await backend.get(key)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    },
    set: (key, data) => backend.set(key, new Blob([data as BlobPart])),
    remove: (key) => backend.remove(key),
  }
}

export function createHostAudio(deps: { backend: AudioStorageBackend; revisionOf: (variantId: string, trackId: string) => Promise<number | undefined> }): HostAudioStore {
  return createSharedHostAudio({ files: tabletTrackFiles(deps.backend), revisionOf: deps.revisionOf })
}
