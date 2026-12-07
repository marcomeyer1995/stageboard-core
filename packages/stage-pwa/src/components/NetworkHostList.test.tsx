import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  discoverHosts: vi.fn(),
  hostFingerprint: vi.fn(),
  pairWithHost: vi.fn(),
}))
vi.mock('../lib/native', () => ({
  ...native,
  pairingConfirmation: (name: string) => ({ title: 'Trust?', message: name }),
}))

const { useDialogStore } = await import('../store/useDialogStore')
const { NetworkHostList } = await import('./NetworkHostList')

const one = { name: 'Proberaum', host: '192.168.178.20' }
const two = { name: 'Laptop', host: '192.168.178.21' }

let confirm: ReturnType<typeof vi.fn<(message: string) => Promise<boolean>>>
beforeEach(() => {
  vi.clearAllMocks()
  native.hostFingerprint.mockResolvedValue('AA:BB')
  native.pairWithHost.mockResolvedValue(undefined)
  confirm = vi.fn<(message: string) => Promise<boolean>>().mockResolvedValue(true)
  useDialogStore.setState({ confirm })
})

describe('NetworkHostList - pickSingle (join screen)', () => {
  it('connects to the only host found at once, still asking to trust its fingerprint', async () => {
    native.discoverHosts.mockResolvedValue([one])
    const onPaired = vi.fn()
    const onSearched = vi.fn()
    render(<NetworkHostList autoSearch pickSingle onPaired={onPaired} onSearched={onSearched} />)

    await waitFor(() => expect(native.pairWithHost).toHaveBeenCalledWith('192.168.178.20', 'AA:BB'))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(onSearched).toHaveBeenCalledWith(1)
    expect(onPaired).toHaveBeenCalled()
  })

  it('does not connect when the fingerprint is not trusted', async () => {
    native.discoverHosts.mockResolvedValue([one])
    confirm.mockResolvedValue(false)
    render(<NetworkHostList autoSearch pickSingle />)

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(native.pairWithHost).not.toHaveBeenCalled()
  })

  it('lets the user choose when more than one host answers', async () => {
    native.discoverHosts.mockResolvedValue([one, two])
    render(<NetworkHostList autoSearch pickSingle />)

    expect(await screen.findByText('Laptop')).toBeInTheDocument()
    expect(screen.getByText('Proberaum')).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('reports none found and offers to search again', async () => {
    native.discoverHosts.mockResolvedValue([])
    const onSearched = vi.fn()
    render(<NetworkHostList autoSearch pickSingle onSearched={onSearched} />)

    expect(await screen.findByRole('button', { name: 'Erneut suchen' })).toBeInTheDocument()
    expect(onSearched).toHaveBeenCalledWith(0)
  })

  it('without pickSingle the only host found is just listed', async () => {
    native.discoverHosts.mockResolvedValue([one])
    render(<NetworkHostList autoSearch />)

    expect(await screen.findByText('Proberaum')).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
  })
})
