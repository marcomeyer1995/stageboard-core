import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveFile = vi.fn()
const backupFolderReady = vi.fn(async () => true)
vi.mock('./native', () => ({ saveFile, backupFolderReady, isNativeApp: () => true }))
vi.mock('./bandBackupDevice', () => ({ audioFromDeviceOrHost: vi.fn(async () => new Blob(['host'])) }))
vi.mock('./audioCache', () => ({ cacheKey: (v: string, t: string) => `${v}:${t}`, getCached: vi.fn(async () => null) }))
vi.mock('./workspaceSnapshot', async (importOriginal) => {
  const real = await importOriginal<typeof import('./workspaceSnapshot')>()
  return {
    ...real,
    buildWorkspaceSnapshot: vi.fn(async (workspaceId: string, about: { bandName?: string; exportedBy?: string }) => ({
      version: 1,
      workspaceId,
      exportedAt: '2026-12-10T03:00:00.000Z',
      ...about,
      collections: {
        songs: [{ _id: 'songs:s1', _rev: '1-a', id: 's1', title: 'TNT' }],
        'song-variants': [{ _id: 'song-variants:v1', _rev: '1-a', id: 'v1', songId: 's1', label: 'Original', tracks: [{ id: 't1', label: 'Mix' }] }],
      },
    })),
  }
})
vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))

const { autoBackupDue, autoBackupSuffix, runAutoBackup } = await import('./autoBackup')
const { useAutoBackupStore } = await import('../store/useAutoBackupStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { useShowStateStore } = await import('../store/useShowStateStore')

beforeEach(() => {
  saveFile.mockReset()
  saveFile.mockImplementation(async (_name: string, _mime: string, write: (sink: (c: Uint8Array) => Promise<void>) => Promise<void>) => {
    await write(async () => undefined)
    return true
  })
  backupFolderReady.mockResolvedValue(true)
  useAutoBackupStore.setState({ folder: { uri: 'content://tree/backup', name: 'Backup' }, enabled: true, dailyAt: '03:00', keep: 5, running: false, lastRunAt: null, lastSuccessAt: null, lastError: null, missingAudio: [] })
  useWorkspaceStore.setState({
    workspaces: [
      { id: 'band-a', name: 'Band A', isAdmin: true },
      { id: 'band-b', name: 'Band/B', isAdmin: false },
    ],
    activeWorkspaceId: 'band-a',
  })
})

describe('automatic backup on this device (#363)', () => {
  it('writes every band into the chosen folder, keeping only its own automatic files per band', async () => {
    await runAutoBackup(() => new Date('2026-12-10T03:00:00Z'))
    expect(saveFile).toHaveBeenCalledTimes(2)
    expect(saveFile.mock.calls[0]![0]).toMatch(/_StageBoard-Backup_Band A_Auto\.zip$/)
    expect(saveFile.mock.calls[0]![3]).toEqual({ folder: 'content://tree/backup', pruneSuffix: '_StageBoard-Backup_Band A_Auto.zip', keep: 5 })
    expect(saveFile.mock.calls[1]![3]).toMatchObject({ pruneSuffix: autoBackupSuffix('Band/B', 'band-b') })
    // The other band's audio only from this device's cache: not there, so left out and named.
    expect(useAutoBackupStore.getState()).toMatchObject({ lastSuccessAt: '2026-12-10T03:00:00.000Z', lastError: null, missingAudio: ['TNT – Mix'], running: false })
  })

  it('says so when the folder is gone - and writes nothing', async () => {
    backupFolderReady.mockResolvedValue(false)
    await runAutoBackup(() => new Date('2026-12-10T03:00:00Z'))
    expect(saveFile).not.toHaveBeenCalled()
    expect(useAutoBackupStore.getState()).toMatchObject({ lastError: 'folder', lastSuccessAt: null })
  })

  it('is due once a day after its time - never while a song plays, never without a folder', () => {
    const at = new Date()
    at.setHours(3, 30, 0, 0)
    expect(autoBackupDue(at)).toBe(true)
    useShowStateStore.setState({ state: { ...useShowStateStore.getState().state, playbackStatus: 'playing' } })
    expect(autoBackupDue(at)).toBe(false)
    useShowStateStore.setState({ state: { ...useShowStateStore.getState().state, playbackStatus: 'stopped' } })
    useAutoBackupStore.setState({ lastRunAt: at.toISOString() })
    expect(autoBackupDue(at)).toBe(false)
    useAutoBackupStore.setState({ lastRunAt: null, folder: null })
    expect(autoBackupDue(at)).toBe(false)
  })
})
