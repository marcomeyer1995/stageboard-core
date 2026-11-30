import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHostAudio } from 'sync-host'
import { nodeTrackFiles } from './audioStore.js'

const fresh = () => mkdtempSync(join(tmpdir(), 'sb-audio-'))

describe('the laptop audio folder as a host\'s track files (#932)', () => {
  it('keeps one file per track and revision, named <track>@<rev>, and lists them as keys', async () => {
    const dir = fresh()
    const files = nodeTrackFiles(() => dir)
    await files.set('var1:trk1@3', new Uint8Array([1, 2]))
    await files.set('var1:trk2', new Uint8Array([3]))
    expect(readdirSync(join(dir, 'var1')).sort()).toEqual(['trk1@3', 'trk2'])
    expect((await files.listKeys()).sort()).toEqual(['var1:trk1@3', 'var1:trk2'])
    expect(await files.get('var1:trk1@3')).toEqual(new Uint8Array([1, 2]))
    expect(await files.get('var1:trk1@4')).toBeNull()
    await files.remove('var1:trk2')
    expect(await files.listKeys()).toEqual(['var1:trk1@3'])
  })

  it('never leaves the folder: unsafe ids and revisions are refused, odd files are not listed', async () => {
    const dir = fresh()
    const files = nodeTrackFiles(() => dir)
    await expect(files.set('..:x', new Uint8Array([1]))).rejects.toThrow()
    await expect(files.set('v:../x', new Uint8Array([1]))).rejects.toThrow()
    await expect(files.set('v:t@-1', new Uint8Array([1]))).rejects.toThrow()
    expect(await files.get('v:../../etc/passwd')).toBeNull()
    mkdirSync(join(dir, 'v'), { recursive: true })
    writeFileSync(join(dir, 'v', 't.part'), 'half')
    writeFileSync(join(dir, 'v', 'readme.txt'), 'x')
    expect(await files.listKeys()).toEqual([])
  })

  it('under the shared host audio: an upload takes the song list\'s revision, the newest is served, an older file goes', async () => {
    const dir = fresh()
    const audio = createHostAudio({ files: nodeTrackFiles(() => dir), revisionOf: async () => 2 })
    await audio.putAt('v', 't', 1, new Uint8Array([1]))
    await audio.put('v', 't', new Uint8Array([2]))
    expect(readdirSync(join(dir, 'v'))).toEqual(['t@2'])
    expect(await audio.get('v', 't')).toEqual(new Uint8Array([2]))
  })
})

describe('the revision markers from before #932 move into the file names, once', () => {

})
