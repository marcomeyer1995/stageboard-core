import { describe, expect, it, vi } from 'vitest'

vi.mock('./audioClient', () => ({ fetchTrack: vi.fn(), uploadTrack: vi.fn() }))
vi.mock('./audioCache', () => ({ cacheKey: vi.fn(), getCached: vi.fn(), setCached: vi.fn() }))
vi.mock('./native', () => ({ saveFile: vi.fn() }))
const { restoreWorkspaceSnapshot } = vi.hoisted(() => ({ restoreWorkspaceSnapshot: vi.fn(async () => {}) }))
// workspaceSnapshot.ts imports workspaceDb.ts, which constructs a PouchDB at load time.
vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))
vi.mock('./workspaceSnapshot', async (importOriginal) => ({ ...(await importOriginal<typeof import('./workspaceSnapshot')>()), restoreWorkspaceSnapshot }))

const { NotSealedError, readBackupHead, restoreBandBackup, restoreBandFromScratch } = await import('./bandBackupDevice')
const { seal, WrongBandCodeError } = await import('./workspaceSnapshot')
const { WrongBandError } = await import('./workspaceSnapshot')

const backupOf = (workspaceId: string) =>
  new Blob([JSON.stringify({ version: 1, workspaceId, exportedAt: 'x', bandName: 'Band B', collections: { songs: [] } })])

describe('restoreBandBackup (#1127)', () => {
  it('restores a backup of this band', async () => {
    await restoreBandBackup(backupOf('band-a'), 'band-a', () => {})
    expect(restoreWorkspaceSnapshot).toHaveBeenCalledTimes(1)
  })

  it('refuses a backup of another band before writing anything', async () => {
    restoreWorkspaceSnapshot.mockClear()
    await expect(restoreBandBackup(backupOf('band-b'), 'band-a', () => {})).rejects.toBeInstanceOf(WrongBandError)
    expect(restoreWorkspaceSnapshot).not.toHaveBeenCalled()
  })
})

describe('restoreBandFromScratch (#1126)', () => {
  const sealedBackup = async (code: string) =>
    new Blob([
      JSON.stringify({
        version: 1,
        workspaceId: 'band-b',
        exportedAt: 'x',
        bandName: 'Old name',
        collections: { songs: [{ _id: 'songs:s1', _rev: '1-a', id: 's1' }] },
        sealed: await seal([{ _id: 'workspace:access', _rev: '1-a', code, name: 'Band B' }, { _id: 'account:marco', _rev: '1-a' }], code, 1000),
      }),
    ])

  it('sets the band up with its sealed documents when the band code fits', async () => {
    restoreWorkspaceSnapshot.mockClear()
    const band = await restoreBandFromScratch(await sealedBackup('12345678'), '1234 5678', () => {})
    expect(band).toEqual({ workspaceId: 'band-b', name: 'Band B', audio: 0 })
    expect(restoreWorkspaceSnapshot).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'band-b' }), 'band-b', [
      expect.objectContaining({ _id: 'workspace:access' }),
      expect.objectContaining({ _id: 'account:marco' }),
    ])
  })

  it('writes nothing for a wrong band code', async () => {
    restoreWorkspaceSnapshot.mockClear()
    await expect(restoreBandFromScratch(await sealedBackup('12345678'), '87654321', () => {})).rejects.toBeInstanceOf(WrongBandCodeError)
    expect(restoreWorkspaceSnapshot).not.toHaveBeenCalled()
  })

  it('refuses a backup without the sealed part', async () => {
    await expect(restoreBandFromScratch(backupOf('band-b'), '12345678', () => {})).rejects.toBeInstanceOf(NotSealedError)
  })

  it('reads the band data of a file without restoring it', async () => {
    restoreWorkspaceSnapshot.mockClear()
    const head = await readBackupHead(await sealedBackup('12345678'))
    expect(head.workspaceId).toBe('band-b')
    expect(head.sealed).toBeDefined()
    expect(restoreWorkspaceSnapshot).not.toHaveBeenCalled()
  })
})
