import { describe, expect, it, vi } from 'vitest'

vi.mock('./audioClient', () => ({ fetchTrack: vi.fn(), uploadTrack: vi.fn() }))
vi.mock('./audioCache', () => ({ cacheKey: vi.fn(), getCached: vi.fn(), setCached: vi.fn() }))
vi.mock('./native', () => ({ saveFile: vi.fn() }))
const { restoreWorkspaceSnapshot } = vi.hoisted(() => ({ restoreWorkspaceSnapshot: vi.fn(async () => {}) }))
// workspaceSnapshot.ts imports workspaceDb.ts, which constructs a PouchDB at load time.
vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))
vi.mock('./workspaceSnapshot', async (importOriginal) => ({ ...(await importOriginal<typeof import('./workspaceSnapshot')>()), restoreWorkspaceSnapshot }))

const { restoreBandBackup } = await import('./bandBackupDevice')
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
