import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const hostCaps = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../lib/fetchHostCapabilities', () => ({ fetchHostCapabilities: async () => hostCaps.current }))

const { PluginManager } = await import('./PluginManager')
const { usePluginsStore } = await import('../store/usePluginsStore')
const { useDialogStore } = await import('../store/useDialogStore')

const plugin = (id: string, name: string, capabilities: string[]) => ({ id, name, version: '0.0.1', runtime: 'device', capabilities, transports: [], hardwareIds: [], enabled: true, installedAt: 1 })

describe('PluginManager (System cleanup 2026-10-16)', () => {
  it('shows readable capabilities, marks test plugins, and removes only after asking, from ⋯', async () => {
    const uninstall = vi.fn()
    const confirm = vi.fn().mockResolvedValue(true)
    useDialogStore.setState({ confirm } as never)
    usePluginsStore.setState({ installed: [plugin('mock-mixer', 'Mock Mixer', ['mixer']), plugin('midi-clock', 'MIDI-Clock', ['midi-clock'])], uninstall } as never)
    render(<PluginManager kind="test" />)

    expect(screen.getByText(/Mischpult ·/)).toBeInTheDocument()
    expect(screen.getAllByText('Test')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Entfernen' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Menü: Mock Mixer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
    await waitFor(() => expect(uninstall).toHaveBeenCalledWith('mock-mixer'))
    expect(confirm).toHaveBeenCalled()
  })

  it('one row per add-on: on/off from ⋯, a switched-off one dimmed and "aus" (#870)', async () => {
    const setEnabled = vi.fn()
    usePluginsStore.setState({ installed: [plugin('mock-mixer', 'Mock Mixer', ['mixer'])], setEnabled } as never)
    const { rerender } = render(<PluginManager kind="test" />)
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Menü: Mock Mixer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Deaktivieren' }))
    expect(setEnabled).toHaveBeenCalledWith('mock-mixer', false)
    usePluginsStore.setState({ installed: [{ ...plugin('mock-mixer', 'Mock Mixer', ['mixer']), enabled: false }] } as never)
    rerender(<PluginManager kind="test" />)
    expect(screen.getByText(/Mischpult · aus/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Menü: Mock Mixer' }))
    expect(screen.getByRole('button', { name: 'Aktivieren' })).toBeInTheDocument()
  })

  it('lists add-ons that drive gear with the other add-ons, test stand-ins apart (#871)', () => {
    const kemper = { ...plugin('kemper-profiler', 'Kemper Profiler', ['kemper-control']), transports: [{ kind: 'midi' }] }
    usePluginsStore.setState({ installed: [kemper, plugin('mock-mixer', 'Mock Mixer', ['mixer']), plugin('piper-speech', 'Sprachausgabe (Piper)', ['speech-synthesis'])] } as never)
    const shows = (kind: 'extensions' | 'test') => {
      const { unmount } = render(<PluginManager kind={kind} />)
      const found = ['Kemper Profiler', 'Mock Mixer', 'Sprachausgabe (Piper)'].filter((name) => screen.queryByText(name) !== null)
      unmount()
      return found
    }
    expect(shows('extensions')).toEqual(['Kemper Profiler', 'Sprachausgabe (Piper)'])
    expect(shows('test')).toEqual(['Mock Mixer'])
  })

  it('a host add-on this host cannot run says so - not "no heartbeat - host offline?" (#769)', async () => {
    hostCaps.current = { kind: 'android', jobs: [], platform: 'android', arch: 'arm64', database: 'builtin', plugins: [{ id: 'osc', available: false, needs: 'eine Android-Version' }] }
    usePluginsStore.setState({ installed: [{ ...plugin('osc', 'OSC', []), runtime: 'host' }], health: { plugins: {} } } as never)
    render(<PluginManager />)
    expect(await screen.findByText(/läuft auf diesem Host nicht - braucht eine Android-Version/)).toBeInTheDocument()
    hostCaps.current = null
  })

  it('the built-in YouTube says which helper it needs, installed or not - the same line as the catalogue (#1170)', () => {
    const youtube = { ...plugin('youtube-download', 'YouTube', ['video-download']), helpers: { desktop: { program: 'yt-dlp' } } }
    usePluginsStore.setState({ installed: [youtube, plugin('piper-speech', 'Sprachausgabe (Piper)', ['speech-synthesis'])] } as never)
    const { unmount } = render(<PluginManager />)
    expect(screen.getAllByText(/Braucht Hilfsprogramm/)).toHaveLength(1)
    expect(screen.getByText('Braucht Hilfsprogramm: yt-dlp (Desktop)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Was ist ein Hilfsprogramm?' })).toBeInTheDocument()
    unmount()

    // Not installed: the built-in candidate from the app's manifest (desktop yt-dlp + the Android helper app).
    usePluginsStore.setState({ installed: [] } as never)
    render(<PluginManager />)
    expect(screen.getByText(/Braucht Hilfsprogramm: yt-dlp \(Desktop\), de\.stageboard\.helper\.youtube \(Android\)/)).toBeInTheDocument()
  })
})
