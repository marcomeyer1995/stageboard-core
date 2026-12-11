import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const saveBandBackup = vi.fn(async (_id: string, _about: object, onProgress: (done: number, total: number) => void) => {
  onProgress(1, 2)
  return true
})
const restoreBandBackup = vi.fn()
const readBackupHead = vi.fn(async () => ({ workspaceId: 'band-b', bandName: 'Band B', exportedAt: '2026-12-10T08:00:00Z', sealed: {} }))
vi.mock('../lib/bandBackupDevice', () => ({ saveBandBackup, restoreBandBackup, readBackupHead, restoreBandFromScratch: vi.fn(), NotSealedError: class extends Error {} }))
// useWorkspaceStore transitively imports workspaceDb.ts, which constructs a real PouchDB at load time.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { useSyncStore } = await import('../store/useSyncStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { BandSnapshot } = await import('./BandSnapshot')
const { useDialogStore } = await import('../store/useDialogStore')
const { WrongBandError } = await import('../lib/workspaceSnapshot')

function band(isAdmin: boolean) {
  useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Band A', isAdmin }], activeWorkspaceId: 'band-a' })
}

beforeEach(() => {
  useSyncStore.setState({ streams: {}, progress: {}, browserOffline: false })
  saveBandBackup.mockClear()
})

describe('BandSnapshot (#1097)', () => {
  it('lets any member download the band from this device', async () => {
    band(false)
    render(<BandSnapshot />)
    fireEvent.click(screen.getByRole('button', { name: 'Sicherung herunterladen' }))
    await waitFor(() => expect(screen.getByText('Sicherung gespeichert.')).toBeInTheDocument())
    expect(saveBandBackup).toHaveBeenCalledWith('band-a', { bandName: 'Band A', exportedBy: undefined }, expect.any(Function))
  })

  it('says so when the person cancelled saving', async () => {
    band(false)
    saveBandBackup.mockResolvedValueOnce(false)
    render(<BandSnapshot />)
    fireEvent.click(screen.getByRole('button', { name: 'Sicherung herunterladen' }))
    expect(await screen.findByText('Nicht gespeichert.')).toBeInTheDocument()
  })

  it('names the audio files it could not get', async () => {
    band(false)
    const { MissingAudioError } = await import('../lib/workspaceSnapshot')
    saveBandBackup.mockRejectedValueOnce(new MissingAudioError([{ variantId: 'v', trackId: 't', name: 'Tush – Mix', path: 'Audio/Tush/Mix.opus' }]))
    render(<BandSnapshot />)
    fireEvent.click(screen.getByRole('button', { name: 'Sicherung herunterladen' }))
    expect(await screen.findByText(/Nicht gesichert: 1 Audiodatei.*Tush – Mix/)).toBeInTheDocument()
  })

  it('offers restoring only to an admin', () => {
    band(false)
    const { unmount } = render(<BandSnapshot />)
    expect(screen.queryByRole('button', { name: 'Sicherung wiederherstellen…' })).toBeNull()
    unmount()
    band(true)
    render(<BandSnapshot />)
    expect(screen.getByRole('button', { name: 'Sicherung wiederherstellen…' })).toBeInTheDocument()
  })

  it('says so when this device is not in step with the host', () => {
    band(false)
    useSyncStore.getState().setStreamStatus('workspace', 'active')
    render(<BandSnapshot />)
    expect(screen.getByText(/nicht synchronisiert/)).toBeInTheDocument()
  })

  it('says nothing extra when everything is synced', () => {
    band(false)
    render(<BandSnapshot />)
    expect(screen.queryByText(/nicht synchronisiert/)).toBeNull()
  })

  it('refuses a backup of another band with a warning naming both bands (#1127)', async () => {
    band(true)
    const confirm = vi.fn(async (message: string) => !/Band B/.test(message))
    useDialogStore.setState({ confirm })
    restoreBandBackup.mockRejectedValueOnce(new WrongBandError('Band B'))
    const { container } = render(<BandSnapshot />)
    const input = container.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'b.zip')] } })
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2))
    expect(confirm.mock.calls[1]).toEqual([expect.stringMatching(/„Band B“, nicht zu „Band A“/), { title: 'Andere Band', confirmLabel: 'Als eigene Band einrichten' }])
    expect(container.querySelector('[data-restore-backup]')).toBeNull()
  })

  it('sets another band\'s backup up as a band of its own, asking for its band code (#1126)', async () => {
    band(true)
    useDialogStore.setState({ confirm: async () => true })
    restoreBandBackup.mockRejectedValueOnce(new WrongBandError('Band B'))
    const { container } = render(<BandSnapshot />)
    const input = container.querySelector('input[type=file]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['x'], 'b.zip')] } })
    await waitFor(() => expect(screen.getByText('Band B')).toBeInTheDocument())
    expect(readBackupHead).toHaveBeenCalled()
    expect(container.querySelector('[data-restore-backup] input[inputmode=numeric]')).not.toBeNull()
  })
})
