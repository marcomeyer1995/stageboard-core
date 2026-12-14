import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BandHostEntry } from 'shared-types'
import '../i18n'

const save = vi.fn().mockResolvedValue(undefined)
const bandState = vi.hoisted(() => ({ hosts: undefined as BandHostEntry[] | undefined }))
vi.mock('../store/useBandSettingsStore', async () => {
  const { create } = await import('zustand')
  const store = create(() => ({ settings: { id: 'band' as const }, save }))
  return { useBandSettingsStore: Object.assign((select: (s: unknown) => unknown) => select({ settings: { id: 'band', hosts: bandState.hosts }, save }), store) }
})
const playing = vi.hoisted(() => ({ value: false }))
vi.mock('../store/useShowStateStore', () => ({
  useShowStateStore: (select: (s: unknown) => unknown) => select({ state: { playbackStatus: playing.value ? 'playing' : 'stopped' } }),
}))
const promptText = vi.fn<(_title: string, _opts?: Record<string, unknown>) => Promise<string | null>>()
const alert = vi.fn().mockResolvedValue(undefined)
const promptFields = vi.fn<(_title: string, _fields: unknown[], _submit?: string) => Promise<Record<string, string> | null>>()
vi.mock('../store/useDialogStore', () => ({
  useDialogStore: (select: (s: unknown) => unknown) => select({ promptText, alert, promptFields }),
}))
const nearby = vi.hoisted(() => ({ heard: {} as Record<string, unknown> }))
vi.mock('../lib/devicesNearby', () => ({ useNearbyStore: (select: (s: unknown) => unknown) => select({ heard: nearby.heard }) }))
const own = vi.hoisted(() => ({ value: null as { hostId: string; url: string; certFingerprint: string } | null }))
vi.mock('../host/localHost', () => ({ ownHostCandidate: () => Promise.resolve(own.value) }))
vi.mock('../lib/deviceId', () => ({ getDeviceId: () => 'me' }))
const fetchBandHost = vi.fn()
vi.mock('../lib/fetchBandHost', () => ({ fetchBandHost: (input: string) => fetchBandHost(input) }))
vi.mock('../lib/hostUrl', () => ({ getHostUrl: () => 'https://paired.local' }))
const backupJoin = vi.hoisted(() => ({ value: null as 'code-needed' | 'code-wrong' | null, watched: [] as boolean[] }))
vi.mock('../lib/backupJoin', () => ({ useBackupJoin: (watch: boolean) => (backupJoin.watched.push(watch), watch ? backupJoin.value : null) }))
const { HostRole } = await import('./HostRole')

const BOX = 'box-laptop'
/** A box that runs a host by its kind, nothing heard: the address is typed. */
const TYPED = { appIds: [], taken: new Set<string>(), typing: true }
const FP = 'b'.repeat(64)
const heardHost = (id: string, address: string) => ({
  announcement: { id, name: `Tablet ${id}`, version: 1, capabilities: ['host'], role: null, roleBand: null, bands: [], hostPort: 8443, fingerprint: FP },
  address,
  service: `svc-${id}`,
  heardAt: 0,
})
const HOST = { hostId: 'laptop', url: 'https://10.0.0.1:8443', certFingerprint: 'a'.repeat(64) }

beforeEach(() => {
  save.mockClear()
  promptText.mockReset()
  alert.mockClear()
  fetchBandHost.mockReset()
  bandState.hosts = undefined
  playing.value = false
  backupJoin.value = null
  backupJoin.watched = []
  promptFields.mockReset()
  nearby.heard = {}
  own.value = null
})

describe('HostRole (#914)', () => {
  it('sets the box as primary: asks the address (the paired server pre-filled), reads the host, saves it with the box', async () => {
    promptText.mockResolvedValue('https://paired.local')
    fetchBandHost.mockResolvedValue(HOST)
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    fireEvent.click(screen.getByRole('button', { name: /Primary/ }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(promptText.mock.calls[0]![1]).toMatchObject({ defaultValue: 'https://paired.local' })
    expect(save.mock.calls[0]![0].hosts).toEqual([{ ...HOST, equipmentId: BOX, priority: 1 }])
  })

  it('asks the backup address with nothing pre-filled', async () => {
    promptText.mockResolvedValue(null)
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    fireEvent.click(screen.getByRole('button', { name: /Backup/ }))
    await waitFor(() => expect(promptText).toHaveBeenCalled())
    expect(promptText.mock.calls[0]![1]).toMatchObject({ defaultValue: '' })
    expect(save).not.toHaveBeenCalled()
  })

  it('writes nothing and says so when the host does not answer', async () => {
    promptText.mockResolvedValue('10.0.0.9')
    fetchBandHost.mockResolvedValue(null)
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    fireEvent.click(screen.getByRole('button', { name: /Backup/ }))
    await waitFor(() => expect(alert).toHaveBeenCalled())
    expect(save).not.toHaveBeenCalled()
  })

  it('shows the box\'s role, and removing it keeps the other host', async () => {
    bandState.hosts = [
      { ...HOST, equipmentId: BOX, priority: 1 },
      { hostId: 'stage-pc', url: 'https://10.0.0.2:8443', priority: 2 },
    ]
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    expect(screen.getByText('Primary')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /entfernen/i }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0]![0].hosts.map((h: BandHostEntry) => h.hostId)).toEqual(['stage-pc'])
  })

  it('offers no change to a non-admin, only the role', () => {
    bandState.hosts = [{ ...HOST, equipmentId: BOX, priority: 2 }]
    render(<HostRole boxId={BOX} canEdit={false} {...TYPED} />)
    expect(screen.getByText('Backup')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('is locked while a song plays', () => {
    playing.value = true
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it('asks nothing beyond the address for a backup - the primary teaches the fresh host its band (#945)', async () => {
    promptText.mockResolvedValue('https://10.0.0.2:8443')
    fetchBandHost.mockResolvedValue({ hostId: 'stage-pc', url: 'https://10.0.0.2:8443', certFingerprint: 'b'.repeat(64) })
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    fireEvent.click(screen.getByRole('button', { name: /Backup/ }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    // No band code, no second dialog: the host list entry is all the admin does.
    expect(promptText).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0].hosts).toEqual([{ hostId: 'stage-pc', url: 'https://10.0.0.2:8443', certFingerprint: 'b'.repeat(64), equipmentId: BOX, priority: 2 }])
  })
})

describe('HostRole - a Headless Host that serves another band (#1082)', () => {
  it('asks for its host code and stores it with the backup\'s entry', async () => {
    bandState.hosts = [{ ...HOST, hostId: 'laptop', priority: 1 }, { ...HOST, hostId: 'box', url: 'https://10.0.0.9:8443', equipmentId: BOX, priority: 2 }]
    backupJoin.value = 'code-needed'
    promptText.mockResolvedValue(' K7Q-X2M ')
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    expect(screen.getByText(/host-code\.txt/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Host-Code eingeben' }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    const hosts = save.mock.calls[0]![0].hosts as BandHostEntry[]
    expect(hosts.find((h) => h.hostId === 'box')).toMatchObject({ hostCode: 'K7Q-X2M', priority: 2 })
    expect(hosts.find((h) => h.hostId === 'laptop')).not.toHaveProperty('hostCode')
  })

  it('says when the code is wrong, and offers to type it again', () => {
    bandState.hosts = [{ ...HOST, equipmentId: BOX, priority: 2, hostCode: 'XXXX-XXXX' }]
    backupJoin.value = 'code-wrong'
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    expect(screen.getByText('Der Host-Code stimmt nicht.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Host-Code eingeben' })).toBeInTheDocument()
  })

  it('without edit rights: the note, but no button', () => {
    bandState.hosts = [{ ...HOST, equipmentId: BOX, priority: 2 }]
    backupJoin.value = 'code-needed'
    render(<HostRole boxId={BOX} canEdit={false} {...TYPED} />)
    expect(screen.getByText(/host-code\.txt/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Host-Code eingeben' })).not.toBeInTheDocument()
  })

  it('asks only for a backup, not for the primary', () => {
    bandState.hosts = [{ ...HOST, equipmentId: BOX, priority: 1 }]
    backupJoin.value = 'code-needed'
    render(<HostRole boxId={BOX} canEdit {...TYPED} />)
    expect(backupJoin.watched.every((w) => !w)).toBe(true)
    expect(screen.queryByText(/host-code\.txt/)).not.toBeInTheDocument()
  })
})

describe('HostRole - picked from the devices nearby (#1132)', () => {
  it('names the tablet at this box from its announcement - nothing typed', async () => {
    nearby.heard = { a: heardHost('fire', '192.168.1.20') }
    render(<HostRole boxId="device:fire" canEdit appIds={['fire']} taken={new Set()} typing={false} />)
    fireEvent.click(screen.getByRole('button', { name: /Backup/ }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(promptText).not.toHaveBeenCalled()
    expect(save.mock.calls[0]![0].hosts).toEqual([{ hostId: 'fire', url: 'https://192.168.1.20:8443', certFingerprint: FP, equipmentId: 'device:fire', priority: 2 }])
  })

  it('offers this device itself when it may become host', async () => {
    own.value = { hostId: 'me', url: 'https://192.168.1.5:8443', certFingerprint: FP }
    render(<HostRole boxId="device:me" canEdit appIds={['me']} taken={new Set()} typing={false} />)
    fireEvent.click(await screen.findByRole('button', { name: /Primary/ }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0]![0].hosts).toEqual([{ ...own.value, equipmentId: 'device:me', priority: 1 }])
  })

  it('lets the admin choose when several are heard at a host computer, leaving out those on other boxes', async () => {
    nearby.heard = { a: heardHost('pc1', '10.0.0.1'), b: heardHost('pc2', '10.0.0.2'), c: heardHost('fire', '10.0.0.3') }
    promptFields.mockResolvedValue({ host: 'pc2' })
    render(<HostRole boxId={BOX} canEdit appIds={[]} taken={new Set(['fire'])} typing />)
    fireEvent.click(screen.getByRole('button', { name: /Primary/ }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const field = promptFields.mock.calls[0]![1][0] as { options: { value: string }[] }
    expect(field.options.map((o) => o.value)).toEqual(['pc1', 'pc2'])
    expect(save.mock.calls[0]![0].hosts[0]).toMatchObject({ hostId: 'pc2', url: 'https://10.0.0.2:8443' })
  })

  it('shows nothing at a tablet that does not offer itself', () => {
    const { container } = render(<HostRole boxId="device:x" canEdit appIds={['x']} taken={new Set()} typing={false} />)
    expect(container.innerHTML).toBe('')
  })
})
