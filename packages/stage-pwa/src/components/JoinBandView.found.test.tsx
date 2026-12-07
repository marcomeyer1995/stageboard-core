import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The native app with no host yet: founding a band starts this device as the host first (Marco, 2026-12-07).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
    destroy() {
      return Promise.resolve()
    }
  },
}))
vi.mock('../lib/native', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/native')>()), pairsWithHost: () => true, discoverHosts: async () => [] }))
const startOwnHost = vi.hoisted(() => vi.fn())
vi.mock('../host/ownHost', () => ({ startOwnHost }))

const { useHostUrlStore } = await import('../store/useHostUrlStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { JoinBandView } = await import('./JoinBandView')

let addWorkspace: ReturnType<typeof vi.fn<(name: string) => Promise<{ id: string; name: string } | null>>>
beforeEach(() => {
  vi.clearAllMocks()
  useHostUrlStore.setState({ url: null })
  addWorkspace = vi.fn<(name: string) => Promise<{ id: string; name: string } | null>>().mockResolvedValue({ id: 'x', name: 'Neu' })
  useWorkspaceStore.setState({ workspaces: [], activeWorkspaceId: '', listWorkspaces: vi.fn().mockResolvedValue([]), addWorkspace })
})

async function found() {
  render(<JoinBandView />)
  fireEvent.click(screen.getByRole('tab', { name: 'Neue Band' }))
  fireEvent.change(screen.getByLabelText('Name der neuen Band'), { target: { value: 'Neu' } })
}

describe('JoinBandView - founding a band without a host (native app)', () => {
  it('starts this device as the host, then founds the band on it', async () => {
    startOwnHost.mockResolvedValue(null)
    await found()
    expect(screen.getByRole('switch', { name: 'Andere Geräte dürfen beitreten' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    await waitFor(() => expect(addWorkspace).toHaveBeenCalledWith('Neu'))
    expect(startOwnHost).toHaveBeenCalledTimes(1)
  })

  it('founds nothing when the host does not start, and says why', async () => {
    startOwnHost.mockResolvedValue('port busy')
    await found()
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    expect(await screen.findByText('Der Host auf diesem Gerät startet nicht: port busy')).toBeInTheDocument()
    expect(addWorkspace).not.toHaveBeenCalled()
  })

  it('with the switch off, keeps the band to this device alone', async () => {
    await found()
    fireEvent.click(screen.getByRole('switch', { name: 'Andere Geräte dürfen beitreten' }))
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    await waitFor(() => expect(addWorkspace).toHaveBeenCalledWith('Neu'))
    expect(startOwnHost).not.toHaveBeenCalled()
  })

  it('with a host paired, founds on it - no switch', async () => {
    useHostUrlStore.setState({ url: 'https://192.168.178.158' })
    await found()
    expect(screen.queryByRole('switch', { name: 'Andere Geräte dürfen beitreten' })).not.toBeInTheDocument()
    expect(screen.getByText('Die Band wird auf dem Host 192.168.178.158 angelegt.')).toBeInTheDocument()
  })

  it('with a host that already has bands, founds on this device instead - a fresh install can always found a band', async () => {
    useHostUrlStore.setState({ url: 'https://192.168.178.158' })
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue([{ id: 'b1', name: 'Andere Band' }]) })
    let urlWhenStarted: string | null = 'unset'
    startOwnHost.mockImplementation(async () => {
      urlWhenStarted = useHostUrlStore.getState().url
      return null
    })
    await found()
    expect(await screen.findByText('Der gefundene Host hat schon Bands. Die neue Band läuft auf diesem Gerät.')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Andere Geräte dürfen beitreten' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    await waitFor(() => expect(addWorkspace).toHaveBeenCalledWith('Neu'))
    expect(urlWhenStarted).toBeNull()
  })
})
