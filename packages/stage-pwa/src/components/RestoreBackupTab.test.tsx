import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const readBackupHead = vi.fn()
const restoreBandFromScratch = vi.fn()
class NotSealedError extends Error {}
vi.mock('../lib/bandBackupDevice', () => ({ readBackupHead, restoreBandFromScratch, NotSealedError }))
// useWorkspaceStore transitively imports workspaceDb.ts, which constructs a real PouchDB at load time.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { WrongBandCodeError } = await import('../lib/workspaceSnapshot')
const { RestoreBackupTab } = await import('./RestoreBackupTab')

const head = { version: 1, workspaceId: 'band-b', exportedAt: '2026-12-09T18:00:00Z', bandName: 'Band B', exportedBy: 'Marco', collections: {}, sealed: {} }

function pick(container: HTMLElement) {
  const input = container.querySelector('input[type=file]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['x'], 'backup.zip')] } })
}

beforeEach(() => {
  useWorkspaceStore.setState({ workspaces: [], activeWorkspaceId: undefined })
  readBackupHead.mockReset()
  restoreBandFromScratch.mockReset()
})

describe('RestoreBackupTab (#1126)', () => {
  it('shows whose band the file is, asks for the band code and sets the band up without a host', async () => {
    readBackupHead.mockResolvedValue(head)
    restoreBandFromScratch.mockResolvedValue({ workspaceId: 'band-b', name: 'Band B', audio: 2 })
    const { container } = render(<RestoreBackupTab />)
    pick(container)
    expect(await screen.findByText('Band B')).toBeInTheDocument()
    expect(screen.getByText(/von Marco/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Bandcode'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Band wiederherstellen' }))
    await waitFor(() => expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('band-b'))
    expect(useWorkspaceStore.getState().workspaces).toEqual([{ id: 'band-b', name: 'Band B', isAdmin: true, restored: true }])
  })

  it('says so when the band code does not fit, and adds nothing', async () => {
    readBackupHead.mockResolvedValue(head)
    restoreBandFromScratch.mockRejectedValue(new WrongBandCodeError())
    const { container } = render(<RestoreBackupTab />)
    pick(container)
    fireEvent.change(await screen.findByLabelText('Bandcode'), { target: { value: '00000000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Band wiederherstellen' }))
    expect(await screen.findByText('Der Bandcode passt nicht zu dieser Sicherung.')).toBeInTheDocument()
    expect(useWorkspaceStore.getState().workspaces).toEqual([])
  })

  it('turns down an older backup without the sealed part', async () => {
    readBackupHead.mockResolvedValue({ ...head, sealed: undefined })
    const { container } = render(<RestoreBackupTab />)
    pick(container)
    expect(await screen.findByText(/Diese Sicherung ist älter/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Bandcode')).toBeNull()
  })

  it('turns down a band already on this device', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-b', name: 'Band B' }], activeWorkspaceId: 'band-b' })
    readBackupHead.mockResolvedValue(head)
    const { container } = render(<RestoreBackupTab />)
    pick(container)
    expect(await screen.findByText(/ist schon auf diesem Gerät/)).toBeInTheDocument()
  })
})
