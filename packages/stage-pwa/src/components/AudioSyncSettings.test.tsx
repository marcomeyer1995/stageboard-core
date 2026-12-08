import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))
const held = vi.hoisted(() => ({ keys: [] as string[] }))
vi.mock('../lib/audioStorageBackend', () => ({ getAudioStorageBackend: () => ({ listKeys: async () => held.keys, get: vi.fn(), set: vi.fn(), remove: vi.fn() }) }))
vi.mock('../lib/audioStorageManager', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/audioStorageManager')>()), getStorageEstimate: async () => ({ usageBytes: 0, quotaBytes: 10 ** 10 }) }))

const { AudioSyncSettings } = await import('./AudioSyncSettings')
const { useAndroidHostStore } = await import('../store/useAndroidHostStore')
const { useAudioSyncStore } = await import('../store/useAudioSyncStore')
const { useSongVariantsStore } = await import('../store/useSongVariantsStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')

const track = (id: string) => ({ id, name: id, role: 'backing', sizeBytes: 1000 })

beforeEach(() => {
  useWorkspaceStore.setState({ activeWorkspaceId: 'band' })
  useAudioSyncStore.setState({ byWorkspace: { band: 'none' }, stemsByWorkspace: {} })
  useSongVariantsStore.setState({ variants: [{ id: 'v1', songId: 's1', name: 'Original', tracks: [track('t1'), track('t2')] }] as never })
  held.keys = ['v1:t1']
})

describe('audio settings while this device is a band host (#932)', () => {
  it('shows the forced "Komplett", fixed, with the reason and how many tracks are here', async () => {
    useAndroidHostStore.getState().set({ running: true })
    render(<AudioSyncSettings />)
    expect(screen.getByText(/Als Host hält dieses Gerät alle Tracks und Einzelspuren der Band/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText(/1 von 2 sind schon hier/)).toBeInTheDocument())
    for (const name of ['Keine', 'Selektiv', 'Komplett']) for (const button of screen.getAllByRole('radio', { name })) expect(button).toBeDisabled()
  })

  it('not a host: the chosen mode, no note', () => {
    useAndroidHostStore.getState().set({ running: false })
    render(<AudioSyncSettings />)
    expect(screen.queryByText(/Als Host hält/)).not.toBeInTheDocument()
  })
})
