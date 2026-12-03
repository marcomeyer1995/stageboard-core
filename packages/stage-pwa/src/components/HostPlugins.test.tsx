import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'

const install = vi.fn().mockResolvedValue(undefined)
vi.mock('../store/usePluginsStore', async () => {
  const { create } = await import('zustand')
  const repoAddon = { id: 'band-tool', name: 'Band Tool', version: '1.0.0', runtime: 'host', enabled: true, helpers: { android: { package: 'de.band.tool', certSha256: ['a'.repeat(64)] } } }
  return { usePluginsStore: create(() => ({ installed: [{ id: 'youtube-download' }, repoAddon], install, uninstall: vi.fn() })) }
})
vi.mock('./HelperInstall', () => ({ HelperInstall: ({ plugin }: { plugin: { id: string } }) => <span>helper for {plugin.id}</span> }))
const caps = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../lib/fetchHostCapabilities', () => ({ fetchHostCapabilities: async () => caps.current }))

const { HostPlugins } = await import('./HostPlugins')
const { useAndroidHostStore } = await import('../store/useAndroidHostStore')

beforeEach(() => {
  install.mockClear()
  useAndroidHostStore.getState().reset()
})

describe('HostPlugins (docs/25 §6, 2026-11-07)', () => {
  it('installable where the host can run it, greyed with what it lacks where not, installed marked', async () => {
    caps.current = {
      kind: 'desktop',
      jobs: [],
      platform: 'linux',
      arch: 'x64',
      database: 'builtin',
      plugins: [
        { id: 'stem-separation', available: false, needs: 'demucs', note: 'Läuft über Nacht, wenn du es auf einem Laptop startest.' },
        { id: 'osc', available: true, needs: null },
        { id: 'youtube-download', available: true, needs: null },
      ],
    }
    render(<HostPlugins canInstall />)
    expect(await screen.findByText('läuft auf diesem Host nicht - braucht demucs')).toBeInTheDocument()
    // Why it is missing or slow and how to improve it - in the person's words, from the host (#962).
    expect(screen.getByText('Läuft über Nacht, wenn du es auf einem Laptop startest.')).toBeInTheDocument()
    expect(screen.getByText('installiert')).toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: 'Installieren' })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0]!)
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ id: 'osc', enabled: true }))
  })

  it('lists an add-on the band installed from a repository, and offers its helper app when this device is the host (#769)', async () => {
    caps.current = { kind: 'android', jobs: [], platform: 'android', arch: 'arm64', database: 'builtin', plugins: [{ id: 'band-tool', available: false, needs: 'its helper app' }] }
    const { unmount } = render(<HostPlugins canInstall />)
    expect(await screen.findByText('Band Tool')).toBeInTheDocument()
    expect(screen.queryByText('helper for band-tool')).not.toBeInTheDocument()
    unmount()
    useAndroidHostStore.getState().set({ running: true })
    render(<HostPlugins canInstall />)
    expect(await screen.findByText('helper for band-tool')).toBeInTheDocument()
  })

  it('an older server that says nothing: a note instead of a list', async () => {
    caps.current = null
    render(<HostPlugins canInstall />)
    expect(await screen.findByText('Dieser Host meldet noch nicht, was er ausführen kann (ältere Version).')).toBeInTheDocument()
  })
})
