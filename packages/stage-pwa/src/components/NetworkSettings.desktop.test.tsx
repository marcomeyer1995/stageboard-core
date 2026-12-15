import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../i18n'
import i18n from '../i18n'
import type { DesktopBridge } from '../lib/native'
import type { NetworkStatus } from '../lib/network'
import { useDialogStore } from '../store/useDialogStore'

const status: NetworkStatus = { transport: 'wifi', internet: false, ssid: 'Proberaum', signal: 3, wifiOn: true, permitted: true, locationOn: true, canJoin: true, joinFromList: true, hotspotSupport: 'fixed', joined: null }
const network = {
  status: vi.fn(async () => status),
  scan: vi.fn(async () => ({ networks: [{ ssid: 'Proberaum', signal: 3, secure: true }, { ssid: 'Club', signal: 2, secure: true }] })),
  join: vi.fn(async () => undefined),
  startHotspot: vi.fn(async () => ({ ssid: 'StageBoard-AB12', password: 'abcdefghjkmn' })),
  stopHotspot: vi.fn(async () => undefined),
  openWifiPanel: vi.fn(async () => undefined),
}
;(window as unknown as { stageboardDesktop: Partial<DesktopBridge> }).stageboardDesktop = { network }

const { NetworkSettings } = await import('./NetworkSettings')

describe('the network page in the desktop app', () => {
  it('joins a listed network with its password, offers the fixed hotspot, and hides it where there is none', async () => {
    await i18n.changeLanguage('en')
    const promptFields = vi.fn(async () => ({ password: 'geheim123' }))
    useDialogStore.setState({ promptFields } as never)
    const { unmount } = render(<NetworkSettings />)
    await screen.findByText(/Wi-Fi “Proberaum”/)
    expect(screen.getByText(/fixed name and password/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Find networks' }))
    fireEvent.click(await screen.findByText('Club'))
    await waitFor(() => expect(network.join).toHaveBeenCalledWith({ ssid: 'Club', password: 'geheim123' }))
    expect(network.openWifiPanel).not.toHaveBeenCalled()
    unmount()

    network.status.mockResolvedValue({ ...status, hotspotSupport: 'none' })
    render(<NetworkSettings />)
    await screen.findByText(/cannot open a hotspot/)
    expect(screen.queryByRole('button', { name: 'Open hotspot' })).toBeNull()
  })
})
