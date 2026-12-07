import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The native app: a band is always founded on this device, which starts as the host first (Marco, 2026-12-07).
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

describe('JoinBandView - founding a band (native app)', () => {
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

  it.each([
    ['a host paired with no bands', []],
    ['a host paired that already hosts bands', [{ id: 'b1', name: 'Andere Band' }]],
  ])('with %s, still founds on this device and lets that host go (Marco, 2026-12-07)', async (_, bands) => {
    useHostUrlStore.setState({ url: 'https://192.168.178.158' })
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(bands) })
    let urlWhenStarted: string | null = 'unset'
    startOwnHost.mockImplementation(async () => {
      urlWhenStarted = useHostUrlStore.getState().url
      return null
    })
    await found()
    expect(screen.getByRole('switch', { name: 'Andere Geräte dürfen beitreten' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Die Host-Rolle kann später ein anderes Gerät übernehmen.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Neue Band gründen' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    await waitFor(() => expect(addWorkspace).toHaveBeenCalledWith('Neu'))
    expect(urlWhenStarted).toBeNull()
  })
})
