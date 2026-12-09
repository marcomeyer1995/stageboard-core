import { describe, expect, it, vi } from 'vitest'
import { unzipSync } from 'fflate'
import type { BackupAudio } from './bandBackup'
import type { WorkspaceSnapshot } from './workspaceSnapshot'

// workspaceSnapshot.ts (the JSON check) imports workspaceDb.ts, which builds a real PouchDB at load time.
vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))
const { BAND_JSON, MissingAudioError, audioPath, backupAudioList, readBandBackup, writeBandBackup } = await import('./bandBackup')

const snapshot = {
  version: 1,
  workspaceId: 'band-a',
  exportedAt: '2026-12-09T18:00:00.000Z',
  bandName: 'Band A',
  collections: {
    songs: [{ _id: 'songs:s1', _rev: '1-a', id: 's1', title: 'Tush' }],
    'song-variants': [
      {
        _id: 'song-variants:v1',
        _rev: '1-b',
        id: 'v1',
        songId: 's1',
        tracks: [
          { id: 't1', label: 'Mix', fileRev: 2, mimeType: 'audio/ogg' },
          { id: 't/2', label: 'Drums', mimeType: 'audio/ogg' },
        ],
      },
    ],
  },
} as unknown as WorkspaceSnapshot

/** A track bigger than one read step, so it is written in pieces. */
const big = new Uint8Array(1.5 * 1024 * 1024).map((_, i) => (i * 7) % 256)
/** Byte for byte, without a deep comparison of a million entries. */
const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && Buffer.from(a).equals(Buffer.from(b))
const small = new Uint8Array([1, 2, 3])
const files = new Map<string, Blob>([
  ['t1', new Blob([big])],
  ['t/2', new Blob([small])],
])
const getAudio = async (a: BackupAudio) => files.get(a.trackId) ?? null

async function written(getter = getAudio): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  await writeBandBackup(snapshot, getter, async (chunk) => void parts.push(chunk.slice()))
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

describe('band backup with audio (#1097)', () => {
  it('lists every track and stem the variants name', () => {
    expect(backupAudioList(snapshot)).toEqual([
      { variantId: 'v1', trackId: 't1', fileRev: 2, name: 'Tush – Mix' },
      { variantId: 'v1', trackId: 't/2', name: 'Tush – Drums' },
    ])
  })

  it('writes a ZIP any unzip tool reads: the data, then each audio file', async () => {
    const entries = unzipSync(await written())
    expect(Object.keys(entries)).toEqual([BAND_JSON, audioPath('v1', 't1'), audioPath('v1', 't/2')])
    expect(JSON.parse(new TextDecoder().decode(entries[BAND_JSON]))).toMatchObject({ workspaceId: 'band-a', bandName: 'Band A' })
    expect(same(entries[audioPath('v1', 't1')], big)).toBe(true)
    expect(entries[audioPath('v1', 't/2')]).toEqual(small)
  })

  it('reads it back: the data first, then every audio file byte for byte', async () => {
    const order: string[] = []
    const audio = new Map<string, Uint8Array>()
    await readBandBackup(
      new Blob([await written()]),
      async (data) => void order.push(`data:${data.workspaceId}`),
      async (variantId, trackId, data) => {
        order.push(`${variantId}/${trackId}`)
        audio.set(trackId, new Uint8Array(await data.arrayBuffer()))
      },
    )
    expect(order).toEqual(['data:band-a', 'v1/t1', 'v1/t/2'])
    expect(same(audio.get('t1'), big)).toBe(true)
    expect(audio.get('t/2')).toEqual(small)
  })

  it('stops and names every file it could not get - a backup without a track is none', async () => {
    const error = await written(async () => null).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(MissingAudioError)
    expect((error as InstanceType<typeof MissingAudioError>).missing.map((a: BackupAudio) => a.name)).toEqual(['Tush – Mix', 'Tush – Drums'])
  })

  it('still reads an older data-only JSON backup', async () => {
    let data: WorkspaceSnapshot | null = null
    await readBandBackup(new Blob([JSON.stringify(snapshot)]), async (d) => void (data = d), async () => {
      throw new Error('no audio in a JSON backup')
    })
    expect(data).toMatchObject({ workspaceId: 'band-a' })
  })
})
