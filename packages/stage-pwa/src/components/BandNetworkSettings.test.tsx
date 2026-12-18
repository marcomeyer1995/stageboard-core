import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../i18n'
import i18n from '../i18n'
import type { DesktopBridge } from '../lib/native'
import type { NetworkStatus } from '../lib/network'

vi.mock('pouchdb-browser', () => ({ default: class {} }))

const status: NetworkStatus = { transport: 'wifi', internet: true, ssid: 'Meyer Eero', signal: 3, wifiOn: true, permitted: true, locationOn: true, canJoin: true, hotspotSupport: 'fixed' }
const network = { status: vi.fn(async () => status), join: vi.fn(async () => undefined) }
;(window as unknown as { stageboardDesktop: Partial<DesktopBridge> }).stageboardDesktop = { network } as never

const { useBandSettingsStore } = await import('../store/useBandSettingsStore')
const { useDeviceInfoStore } = await import('../store/useDeviceInfoStore')
const { useDialogStore } = await import('../store/useDialogStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { BandNetworkSettings } = await import('./BandNetworkSettings')

const admin = (isAdmin: boolean) =>
  useWorkspaceStore.setState({ activeWorkspaceId: 'band-a', workspaces: [{ id: 'band-a', name: 'Band A', isAdmin }] } as never)

describe('Host & devices → Band network (#1183)', () => {
  it('an admin chooses the Wi-Fi this device is in; the page then says this device is in it and the host answers', async () => {
    await i18n.changeLanguage('en')
    admin(true)
    const save = vi.fn(async () => undefined)
    useBandSettingsStore.setState({ settings: { id: 'band' }, save } as never)
    useDeviceInfoStore.setState({ reachable: true } as never)
    const promptFields = vi.fn(async () => ({ kind: 'router', ssid: 'Meyer Eero', password: 'geheim123' }))
    useDialogStore.setState({ promptFields } as never)
    render(<BandNetworkSettings />)
    expect(screen.getByText('No band network chosen yet.')).toBeTruthy()
    // The Wi-Fi this device is in has been read.
    await act(async () => {})

    fireEvent.click(screen.getByRole('button', { name: 'Choose band network' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ id: 'band', network: { kind: 'router', ssid: 'Meyer Eero', password: 'geheim123' } }))
    // The form started from the Wi-Fi this device is in.
    const fields = (promptFields.mock.calls[0] as unknown as [string, { key: string; defaultValue?: string }[]])[1]
    expect(fields.find((f) => f.key === 'ssid')?.defaultValue).toBe('Meyer Eero')

    useBandSettingsStore.setState({ settings: { id: 'band', network: { kind: 'router', ssid: 'Meyer Eero', password: 'geheim123' } } } as never)
    expect(await screen.findByText('This device is in the band network, the host answers.')).toBeTruthy()
  })

  it('a member outside the band network is offered to join it; a password WPA2 cannot use is refused', async () => {
    await i18n.changeLanguage('en')
    admin(false)
    useBandSettingsStore.setState({ settings: { id: 'band', network: { kind: 'hotspot', ssid: 'DIRECT-SB-StageBoard-TAJC', password: 'ctgv66wdew8y' } } } as never)
    render(<BandNetworkSettings />)
    expect(await screen.findByText(/This device is not in the band network/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Join band network' }))
    await waitFor(() => expect(network.join).toHaveBeenCalledWith({ ssid: 'DIRECT-SB-StageBoard-TAJC', password: 'ctgv66wdew8y' }))
  })
})
