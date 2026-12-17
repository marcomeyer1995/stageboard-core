import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { SystemStatus } from '../lib/systemStatus'

// usePluginsStore transitively imports workspaceDb.ts, which constructs a real PouchDB at
// module load time - unavailable under happy-dom (see workspaceDb.test.ts's identical mock).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

// The live layer itself is systemStatus.test.ts's job - here only what the widget does with it.
const EMPTY: SystemStatus = { loading: false, noSetup: false, entries: [], exceptions: [], devices: 0, faults: 0, warnings: 0 }
let current: SystemStatus = EMPTY
vi.mock('../lib/useSystemStatus', () => ({ useSystemStatus: () => current }))

const { useClockSyncStore } = await import('../store/useClockSyncStore')
const { usePluginsStore } = await import('../store/usePluginsStore')
const { SystemHealthWidget } = await import('./SystemHealthWidget')

beforeEach(() => {
  current = EMPTY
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

describe('SystemHealthWidget - where it is stuck (#1148)', () => {
  const caro = { id: 'b', group: 'band' as const, name: 'Tablet Caro', status: 'error' as const, notes: [{ status: 'error' as const, key: 'offline' as const }] }
  const kemper = { id: 'kemper', group: 'gear' as const, name: 'Kemper Marco', status: 'error' as const, notes: [{ status: 'error' as const, key: 'driverSilent' as const, name: 'Kemper' }] }
  const marco = { id: 'a', group: 'band' as const, name: 'Tablet Marco', status: 'ok' as const, notes: [{ status: 'ok' as const, key: 'online' as const }] }

  it('all green: one line "Alles da" with the number of devices, nothing else', () => {
    current = { ...EMPTY, entries: [marco], devices: 6 }
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByRole('button', { name: 'Alles da - 6 Geräte' })).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('shows only the exceptions, by name and with what is wrong - no internal ids', () => {
    current = { ...EMPTY, entries: [caro, kemper, marco], exceptions: [caro, kemper], devices: 6, faults: 2 }
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByRole('button', { name: '2 Fehler' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tablet Caro · offline' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kemper Marco · Treiber Kemper meldet sich nicht' })).toBeInTheDocument()
    expect(screen.queryByText('Tablet Marco')).toBeNull()
  })

  it('a tap opens the full list with every finding in words', () => {
    current = { ...EMPTY, entries: [{ id: 'master', group: 'master', name: '', status: 'error', notes: [{ status: 'error', key: 'noMaster' }] }, caro, marco], exceptions: [caro], devices: 6, faults: 2 }
    render(<SystemHealthWidget config={{}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Tablet Caro · offline' }))
    const sheet = screen.getByRole('dialog', { name: 'System-Status' })
    expect(within(sheet).getByText('Master')).toBeInTheDocument()
    expect(within(sheet).getByText(/niemand hat den Master/)).toBeInTheDocument()
    expect(within(sheet).getByText('Tablet Marco')).toBeInTheDocument()
    expect(within(sheet).getByText(/App offen/)).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('says when it is still asking, and when the band has no stage map yet', () => {
    current = { ...EMPTY, loading: true }
    const { unmount } = render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText('Zustand wird abgefragt…')).toBeInTheDocument()
    unmount()
    current = { ...EMPTY, noSetup: true }
    render(<SystemHealthWidget config={{}} />)
    expect(screen.getByText(/Noch keine Bühnenkarte/)).toBeInTheDocument()
  })
})
