import { describe, expect, it } from 'vitest'
import { createHostAudio, type TrackFiles } from './hostAudio.js'

const memoryFiles = (): TrackFiles & { keys: () => string[] } => {
  const files = new Map<string, Uint8Array>()
  return {
    listKeys: async () => [...files.keys()],
    get: async (key) => files.get(key) ?? null,
    set: async (key, data) => void files.set(key, data),
    remove: async (key) => void files.delete(key),
    keys: () => [...files.keys()].sort(),
  }
}

describe('a host\'s audio, the same on every host (#932)', () => {
  it('putAt keeps a file under the revision it was fetched for and drops every other file of the track', async () => {
    const files = memoryFiles()
    const audio = createHostAudio({ files, revisionOf: async () => 99 })
    await files.set('v:t', new Uint8Array([1]))
    await files.set('v:t@2', new Uint8Array([2]))
    await files.set('v:u@1', new Uint8Array([3]))
    await audio.putAt('v', 't', 3, new Uint8Array([4]))
    expect(files.keys()).toEqual(['v:t@3', 'v:u@1'])
    await audio.putAt('v', 'u', undefined, new Uint8Array([5]))
    expect(files.keys()).toEqual(['v:t@3', 'v:u'])
  })

  it('reports what it holds as keys, the form a holder is compared in', async () => {
    const files = memoryFiles()
    const audio = createHostAudio({ files, revisionOf: async () => 4 })
    await audio.put('v', 't', new Uint8Array([1]))
    expect(await audio.heldKeys()).toEqual(['v:t@4'])
  })
})
