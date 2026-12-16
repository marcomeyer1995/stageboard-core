import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { HEALTH_TIMEOUT_MS, type PluginInstallation } from 'shared-types'

// usePluginsStore transitively imports workspaceDb.ts, which constructs a real PouchDB at
// module load time - unavailable under happy-dom (see workspaceDb.test.ts's identical mock).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { useClockSyncStore } = await import('../store/useClockSyncStore')
const { usePluginsStore } = await import('../store/usePluginsStore')
const { SystemHealthWidget } = await import('./SystemHealthWidget')

beforeEach(() => {
  usePluginsStore.setState({ installed: [], health: { plugins: {} } })
  useClockSyncStore.getState().reset()
})

describe('SystemHealthWidget - Uhrzeit-Sync', () => {
  it('shows "not yet synchronized" before the first successful sync', () => {
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText('Noch nicht synchronisiert')).toBeInTheDocument()
  })

  it('shows offset, drift, and time-since-sync after a successful sync', () => {
    useClockSyncStore.getState().setSync({ offsetMs: 12, rttMs: 8, jitterMs: 3, driftMs: 2 })
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText(/^Offset \+12 ms · Drift 2 ms · vor \d+s$/)).toBeInTheDocument()
  })

  it('renders a negative offset with a minus sign, not a double sign', () => {
    useClockSyncStore.getState().setSync({ offsetMs: -7, rttMs: 8, jitterMs: 1, driftMs: 1 })
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText(/^Offset -7 ms/)).toBeInTheDocument()
  })

  it('shows a "?" drift and a green dot right after the first-ever sync, with nothing yet to compare against', () => {
    useClockSyncStore.getState().setSync({ offsetMs: 5, rttMs: 10, jitterMs: 2, driftMs: null })
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText(/Drift \? ms/)).toBeInTheDocument()
    const dot = screen.getByText(/Drift \? ms/).firstChild as HTMLElement
    expect(dot).toHaveClass('bg-ok')
  })

  it('flags a genuinely drifting offset (large cross-sync drift) amber, even with a noisy burst\'s raw jitter', () => {
    // A single noisy burst's own RTT spread (jitterMs) is no longer what drives the color -
    // see clockSync.ts's #31 follow-up doc comment: this specifically confirms that a huge
    // jitterMs alone does NOT flag amber unless driftMs also crosses the threshold.
    useClockSyncStore.getState().setSync({ offsetMs: 5, rttMs: 40, jitterMs: 400, driftMs: 45 })
    render(<SystemHealthWidget config={{}} />)
    const dot = screen.getByText(/Drift 45 ms/).firstChild as HTMLElement
    expect(dot).toHaveClass('bg-warn')
  })

  it('flags a stable offset (small cross-sync drift) green, even with a noisy burst\'s raw jitter', () => {
    useClockSyncStore.getState().setSync({ offsetMs: 5, rttMs: 40, jitterMs: 373, driftMs: 3 })
    render(<SystemHealthWidget config={{}} />)
    const dot = screen.getByText(/Drift 3 ms/).firstChild as HTMLElement
    expect(dot).toHaveClass('bg-ok')
  })
})

describe('SystemHealthWidget - capabilities', () => {
  it('shows the empty-state message when no plugins are installed', () => {
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText('Keine Plugins installiert.')).toBeInTheDocument()
  })
})

describe('SystemHealthWidget - states and the sheet that explains them (#1148)', () => {
  const base = { version: '1.0.0', runtime: 'host' as const, transports: [], hardwareIds: [], enabled: true, installedAt: 0 }
  const installed: PluginInstallation[] = [
    { ...base, id: 'kemper', name: 'Kemper Profiler', capabilities: ['kemper-control'] },
    { ...base, id: 'mock-mixer', name: 'Mock Mixer', capabilities: ['mock-mixer-control'] },
    { ...base, id: 'analysis', name: 'Analyse', capabilities: ['audio-analysis'] },
  ]

  beforeEach(() => {
    const now = Date.now()
    usePluginsStore.setState({
      installed,
      health: {
        plugins: {
          kemper: { status: 'online', lastSeenAt: now - HEALTH_TIMEOUT_MS - 60_000 },
          'mock-mixer': { status: 'error', lastSeenAt: now + 60_000 },
          analysis: { status: 'online', lastSeenAt: now + 60_000 },
        },
      },
    })
  })

  it('shows a stale heartbeat grey as "Nicht verbunden", a reported error red as "Gestört"', () => {
    render(<SystemHealthWidget config={{}} />)
    const kemper = screen.getByRole('button', { name: /kemper-control/ })
    expect(within(kemper).getByText('Nicht verbunden')).toBeInTheDocument()
    expect(kemper.querySelector('.bg-control-strong-hover')).not.toBeNull()
    const mixer = screen.getByRole('button', { name: /mock-mixer-control/ })
    expect(within(mixer).getByText('Gestört')).toBeInTheDocument()
    expect(mixer.querySelector('.bg-danger')).not.toBeNull()
    expect(within(screen.getByRole('button', { name: /audio-analysis/ })).getByText('Online')).toBeInTheDocument()
  })

  it('tapping an entry opens a sheet with the state and its reason in plain words', () => {
    render(<SystemHealthWidget config={{}} />)
    fireEvent.click(screen.getByRole('button', { name: /kemper-control/ }))
    const sheet = screen.getByRole('dialog', { name: 'kemper-control' })
    expect(within(sheet).getByText(/„Kemper Profiler“ hat sich seit mehr als 15 Sekunden nicht gemeldet/)).toBeInTheDocument()
    expect(within(sheet).getByText(/^Nicht verbunden heißt/)).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /mock-mixer-control/ }))
    const errorSheet = screen.getByRole('dialog', { name: 'mock-mixer-control' })
    expect(within(errorSheet).getByText('Das Add-on „Mock Mixer“ meldet selbst einen Fehler.')).toBeInTheDocument()
    expect(within(errorSheet).getByText(/^Gestört heißt/)).toBeInTheDocument()
  })
})
