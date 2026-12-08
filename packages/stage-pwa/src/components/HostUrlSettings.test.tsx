import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { useDevicesStore } from '../store/useDevicesStore'
import { useHostEpochStore } from '../lib/hostEpoch'
import { HostUrlSettings } from './HostUrlSettings'

// The device list's database is a real PouchDB at module load - unavailable under happy-dom.
vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))

beforeEach(() => {
  vi.stubEnv('VITE_HOST_URL', 'https://stageboard.local')
  useHostUrlStore.setState({ url: null })
  useHostEpochStore.setState({ currentHostId: undefined })
  useDevicesStore.setState({ devices: [], hosts: [] })
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('HostUrlSettings', () => {
  it('names the host and its kind, the address only below (#1092)', () => {
    const entry = { lastSeenAt: 0, firstSeenAt: 0, revoked: false }
    useDevicesStore.setState({ hosts: [{ id: 'dev01', name: 'Stageboard Dev01', host: true, ...entry }], devices: [{ id: 'fire', name: 'Fire Dev', ...entry }] })
    useHostEpochStore.setState({ currentHostId: 'dev01' })
    const { rerender } = render(<HostUrlSettings />)
    expect(screen.getByText('Stageboard Dev01')).toBeInTheDocument()
    expect(screen.getByText('(Host)')).toBeInTheDocument()
    expect(screen.getByText('https://stageboard.local')).toBeInTheDocument()

    // A tablet host is one of the band's devices.
    useHostEpochStore.setState({ currentHostId: 'fire' })
    rerender(<HostUrlSettings />)
    expect(screen.getByText('Fire Dev')).toBeInTheDocument()
    expect(screen.getByText('(Gerät der Band)')).toBeInTheDocument()
  })

  it('shows the automatic address read-only and asks for nothing', () => {
    render(<HostUrlSettings />)

    expect(screen.getByText('https://stageboard.local')).toBeInTheDocument()
    expect(screen.getByText('(automatisch)')).toBeInTheDocument()
    expect(screen.queryByText('Zurücksetzen auf automatisch')).not.toBeInTheDocument()
    // The override input exists only inside the collapsed "Erweitert" disclosure.
    expect(screen.getByLabelText('Host-Adresse').closest('details')).not.toHaveAttribute('open')
  })

  it('flags a manual override openly and resets it back to automatic', () => {
    useHostUrlStore.setState({ url: 'https://192.168.178.99' })
    render(<HostUrlSettings />)

    expect(screen.getByText('https://192.168.178.99')).toBeInTheDocument()
    expect(screen.getByText('(manuell eingetragen)')).toBeInTheDocument()
    expect(screen.getByText(/ersetzt auf diesem Gerät die automatische \(https:\/\/stageboard\.local\)/)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Zurücksetzen auf automatisch'))

    expect(useHostUrlStore.getState().url).toBeNull()
    expect(screen.getByText('(automatisch)')).toBeInTheDocument()
  })

  it('saves a different address as an override', () => {
    render(<HostUrlSettings />)

    fireEvent.change(screen.getByLabelText('Host-Adresse'), { target: { value: 'https://192.168.178.99/' } })
    fireEvent.click(screen.getByText('Speichern'))

    expect(useHostUrlStore.getState().url).toBe('https://192.168.178.99')
  })

  it('does not pin the automatic address when it is typed in', () => {
    useHostUrlStore.setState({ url: 'https://192.168.178.99' })
    render(<HostUrlSettings />)

    fireEvent.change(screen.getByLabelText('Host-Adresse'), { target: { value: 'https://stageboard.local' } })
    fireEvent.click(screen.getByText('Speichern'))

    expect(useHostUrlStore.getState().url).toBeNull()
  })

  it('keeps Speichern disabled while the entry would not change anything', () => {
    render(<HostUrlSettings />)
    expect(screen.getByText('Speichern')).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Host-Adresse'), { target: { value: 'https://stageboard.local/' } })
    expect(screen.getByText('Speichern')).toBeDisabled()
  })
})
