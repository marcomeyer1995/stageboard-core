import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const { HardwareSetupManager } = await import('./HardwareSetupManager')
const { useLogicalDevicesStore } = await import('../store/useLogicalDevicesStore')
const { useDevicesStore } = await import('../store/useDevicesStore')

describe('HardwareSetupManager (System cleanup 2026-10-16)', () => {
  it('Klick and Backing-Track are fixed first rows, their old stand-in roles not listed as gear', () => {
    useDevicesStore.setState({ devices: [] })
    useLogicalDevicesStore.setState({
      devices: [{ id: 'k', name: 'Mock Click', capability: 'click-track', pluginId: 'mock-click', executionTarget: null }],
    } as never)
    render(<HardwareSetupManager />)
    expect(screen.getByRole('group', { name: 'Klick' })).toBeInTheDocument()
    expect(screen.queryByText('Treiber')).not.toBeInTheDocument()
    expect(screen.queryByText(/Mock Click/)).not.toBeInTheDocument()
  })

})
