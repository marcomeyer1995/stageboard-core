import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// useWorkspaceStore now imports workspaceDb.ts (removeWorkspaceLocally's
// destroyLocalWorkspaceDb), which constructs a real PouchDB at module load time - unavailable
// under happy-dom (see workspaceDb.test.ts's identical mock).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
    destroy() {
      return Promise.resolve()
    }
  },
}))

const { useActiveProfileStore } = await import('../store/useActiveProfileStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { JoinBandView } = await import('./JoinBandView')

const workspaceList = [
  { workspaceId: 'band-c', workspaceName: 'Band C' },
  { workspaceId: 'band-d', workspaceName: 'Band D' },
]

const roster = {
  workspaceId: 'band-c',
  workspaceName: 'Band C',
  members: [
    { profileId: 'p1', name: 'Marco', isAdmin: false },
    { profileId: 'p2', name: 'Chris', isAdmin: false },
    { profileId: 'p3', name: 'Jonas', isAdmin: true },
  ],
}

/** Step 1 opens on the QR code (Marco, 2026-12-07) - the band list is behind the "Manuell" tab. */
function chooseByHand() {
  fireEvent.click(screen.getByRole('tab', { name: 'Manuell' }))
}

beforeEach(() => {
  // Matches the real defaults (see useWorkspaceStore.ts) - a brand-new device knows nothing
  // yet, which is exactly the scenario this screen exists for.
  useWorkspaceStore.setState({
    workspaces: [],
    activeWorkspaceId: '',
    // Step 1 always fires listWorkspaces() on mount - every test needs some stub for it, even
    // ones only concerned with a later step.
    listWorkspaces: vi.fn().mockResolvedValue([]),
  })
})

describe('JoinBandView - step 1: workspace list (landing, no code needed)', () => {
  it('opens on the QR code; the band list is behind "Manuell" (Marco, 2026-12-07)', async () => {
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList) })
    render(<JoinBandView />)

    expect(screen.getByRole('tab', { name: 'QR-Code' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Kamera zum Scannen starten')).toBeInTheDocument()
    expect(screen.queryByText('Band C')).not.toBeInTheDocument()

    chooseByHand()
    expect(await screen.findByText('Band C')).toBeInTheDocument()
    expect(screen.queryByText('Kamera zum Scannen starten')).not.toBeInTheDocument()
  })

  it('lists every band the Host hosts on mount, with no code entry', async () => {
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList) })

    render(<JoinBandView />)
    chooseByHand()

    expect(await screen.findByText('Band C')).toBeInTheDocument()
    expect(screen.getByText('Band D')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('8-stelliger Code')).not.toBeInTheDocument()
  })

  it('shows an empty-state message when the server hosts no bands', async () => {
    render(<JoinBandView />)
    chooseByHand()

    expect(await screen.findByText('Keine Band auf diesem Host gefunden.')).toBeInTheDocument()
  })

  it('"Neu laden" re-fetches the workspace list', async () => {
    const listWorkspaces = vi.fn().mockResolvedValue(workspaceList)
    useWorkspaceStore.setState({ listWorkspaces })

    render(<JoinBandView />)
    chooseByHand()
    await screen.findByText('Band C')
    expect(listWorkspaces).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('Neu laden'))

    await waitFor(() => expect(listWorkspaces).toHaveBeenCalledTimes(2))
  })

  it('picking a band advances to the code-entry step without calling fetchRoster yet', async () => {
    const fetchRoster = vi.fn()
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList), fetchRoster })

    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))

    expect(await screen.findByPlaceholderText('8-stelliger Code')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Band C' })).toBeInTheDocument()
    expect(fetchRoster).not.toHaveBeenCalled()
  })

  it('once the server has a band, founding is not offered here - only an admin can (#364)', async () => {
    const listWorkspaces = vi.fn().mockResolvedValue([{ workspaceId: 'a', workspaceName: 'SOAT' }])
    useWorkspaceStore.setState({ listWorkspaces })
    render(<JoinBandView />)
    await waitFor(() => expect(listWorkspaces).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('tab', { name: 'Neue Band' }))
    expect(await screen.findByText(/Weitere Bands legt ein Band-Admin an/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Neue Band gründen' })).not.toBeInTheDocument()
  })

  it('"Neue Band" founds the band under the typed name', async () => {
    const addWorkspace = vi.fn().mockResolvedValue({ id: 'new-id', name: 'New Band' })
    useWorkspaceStore.setState({ addWorkspace })

    render(<JoinBandView />)
    fireEvent.click(screen.getByRole('tab', { name: 'Neue Band' }))
    fireEvent.change(screen.getByLabelText('Name der neuen Band'), { target: { value: 'New Band' } })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Neue Band gründen' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Neue Band gründen' }))

    await waitFor(() => expect(addWorkspace).toHaveBeenCalledWith('New Band'))
    // The browser cannot be a host: no switch for it.
    expect(screen.queryByText('Andere Geräte dürfen beitreten')).not.toBeInTheDocument()
  })

  it('"Manuell" with no band on the host leads to founding one', async () => {
    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(await screen.findByRole('button', { name: 'Neue Band gründen' }))
    expect(screen.getByRole('tab', { name: 'Neue Band' })).toHaveAttribute('aria-selected', 'true')
  })

  it('the "Zugangsdaten manuell eingeben" fallback calls joinWithPassword with the typed id, username and password', () => {
    const joinWithPassword = vi.fn()
    useWorkspaceStore.setState({ joinWithPassword })

    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(screen.getByText('Zugangsdaten manuell eingeben'))
    fireEvent.change(screen.getByPlaceholderText('Band-ID'), { target: { value: 'band-a' } })
    fireEvent.change(screen.getByPlaceholderText('Benutzername'), {
      target: { value: 'stageboard-band-a-p1' },
    })
    fireEvent.change(screen.getByPlaceholderText('Passwort oder PIN'), { target: { value: 'raw-pw' } })
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(joinWithPassword).toHaveBeenCalledWith('band-a', 'stageboard-band-a-p1', 'raw-pw', false)
  })

  it('the "Zugangsdaten manuell eingeben" fallback passes isAdmin true when the checkbox is checked', () => {
    const joinWithPassword = vi.fn()
    useWorkspaceStore.setState({ joinWithPassword })

    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(screen.getByText('Zugangsdaten manuell eingeben'))
    fireEvent.change(screen.getByPlaceholderText('Band-ID'), { target: { value: 'band-a' } })
    fireEvent.change(screen.getByPlaceholderText('Benutzername'), {
      target: { value: 'stageboard-band-a-p1' },
    })
    fireEvent.change(screen.getByPlaceholderText('Passwort oder PIN'), { target: { value: 'raw-pw' } })
    fireEvent.click(screen.getByText('Dies ist ein Admin-Konto'))
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))

    expect(joinWithPassword).toHaveBeenCalledWith('band-a', 'stageboard-band-a-p1', 'raw-pw', true)
  })

  it('falls back to manual selection outside a secure context (happy-dom is not https)', async () => {
    render(<JoinBandView />)
    fireEvent.click(screen.getByText('Kamera zum Scannen starten'))
    expect(await screen.findByText('Kamera braucht HTTPS - Band unter „Manuell“ auswählen.')).toBeInTheDocument()
  })

  it('falls back to manual selection when the camera API itself is unsupported', async () => {
    vi.stubGlobal('isSecureContext', true)
    const originalMediaDevices = navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })

    render(<JoinBandView />)
    fireEvent.click(screen.getByText('Kamera zum Scannen starten'))

    expect(await screen.findByText('Kamera nicht verfügbar auf diesem Gerät.')).toBeInTheDocument()

    Object.defineProperty(navigator, 'mediaDevices', { value: originalMediaDevices, configurable: true })
    vi.unstubAllGlobals()
  })
})

describe('JoinBandView - opened via a ?ws=&code= link (InviteBandView.tsx\'s buildJoinUrl, opened by a native camera app)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('skips straight to step 3, same as a successful in-app QR scan, and clears the query string', async () => {
    window.history.pushState(null, '', '/?ws=band-c&code=12345678')
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    useWorkspaceStore.setState({ fetchRoster })

    render(<JoinBandView />)
    chooseByHand()

    await waitFor(() => expect(fetchRoster).toHaveBeenCalledWith('band-c', '12345678'))
    expect(await screen.findByText('Wer bist du?')).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('does nothing when the URL has no ws/code params', async () => {
    const fetchRoster = vi.fn()
    useWorkspaceStore.setState({ fetchRoster })

    render(<JoinBandView />)
    chooseByHand()

    await screen.findByText('Band beitreten')
    expect(fetchRoster).not.toHaveBeenCalled()
  })
})

describe('JoinBandView - step 2: code entry (scoped to the picked band)', () => {
  async function renderAtCodeEntry() {
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList) })
    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))
    await screen.findByPlaceholderText('8-stelliger Code')
  }

  it('submits the typed 8-digit code via fetchRoster, scoped to the picked workspace, and shows the roster picker on success', async () => {
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    useWorkspaceStore.setState({ fetchRoster })
    await renderAtCodeEntry()

    fireEvent.change(screen.getByPlaceholderText('8-stelliger Code'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))

    await waitFor(() => expect(fetchRoster).toHaveBeenCalledWith('band-c', '12345678'))
    expect(await screen.findByText('Wer bist du?')).toBeInTheDocument()
    expect(screen.getByText(/Band C/)).toBeInTheDocument()
    expect(screen.getByText('Marco', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Chris', { exact: false })).toBeInTheDocument()
  })

  it('strips non-digit characters and caps the code at 8 characters', async () => {
    await renderAtCodeEntry()
    const input = screen.getByPlaceholderText('8-stelliger Code') as HTMLInputElement
    fireEvent.change(input, { target: { value: '12-34ab56 78 99' } })
    expect(input.value).toBe('12345678')
  })

  it('stays on the code-entry step when fetchRoster fails (already alerted by the store)', async () => {
    const fetchRoster = vi.fn().mockResolvedValue(null)
    useWorkspaceStore.setState({ fetchRoster })
    await renderAtCodeEntry()

    fireEvent.change(screen.getByPlaceholderText('8-stelliger Code'), { target: { value: '99999999' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))

    await waitFor(() => expect(fetchRoster).toHaveBeenCalled())
    expect(screen.queryByText('Wer bist du?')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('8-stelliger Code')).toBeInTheDocument()
  })

  it('"Andere Band wählen" returns to the step 1 workspace list', async () => {
    await renderAtCodeEntry()

    fireEvent.click(screen.getByText('Andere Band wählen'))

    expect(await screen.findByText('Band C')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('8-stelliger Code')).not.toBeInTheDocument()
  })
})

describe('JoinBandView - step 3: "wer bist du?" roster picker', () => {
  async function renderAtPicker() {
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    const joinAsMember = vi.fn().mockResolvedValue({ id: 'band-c', name: 'Band C' })
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList), fetchRoster, joinAsMember })

    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))
    fireEvent.change(await screen.findByPlaceholderText('8-stelliger Code'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    await screen.findByText('Wer bist du?')

    return { joinAsMember }
  }

  it('joins immediately (no code prompt at all) when the picked member is not an admin', async () => {
    const { joinAsMember } = await renderAtPicker()

    fireEvent.click(screen.getByText('Marco', { exact: false }))

    await waitFor(() => expect(joinAsMember).toHaveBeenCalledWith('band-c', 'Band C', '12345678', 'p1', undefined))
  })

  it('activates the picked profile locally on a successful join, so App.tsx does not immediately re-ask "wer bist du?" via ProfileRolePickerView', async () => {
    const setActive = vi.fn()
    useActiveProfileStore.setState({ setActive })
    await renderAtPicker()

    fireEvent.click(screen.getByText('Marco', { exact: false }))

    await waitFor(() => expect(setActive).toHaveBeenCalledWith('band-c', 'p1'))
  })

  it('does not activate a profile locally when the join fails (the store itself already alerted why)', async () => {
    const setActive = vi.fn()
    useActiveProfileStore.setState({ setActive })
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    const joinAsMember = vi.fn().mockResolvedValue(null)
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList), fetchRoster, joinAsMember })

    render(<JoinBandView />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))
    fireEvent.change(await screen.findByPlaceholderText('8-stelliger Code'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    await screen.findByText('Wer bist du?')

    fireEvent.click(screen.getByText('Marco', { exact: false }))

    await waitFor(() => expect(joinAsMember).toHaveBeenCalled())
    expect(setActive).not.toHaveBeenCalled()
  })

  it('a second non-admin member also joins immediately, no code prompt (2026-09-02 second follow-up: non-admins never have a password concept)', async () => {
    const { joinAsMember } = await renderAtPicker()

    fireEvent.click(screen.getByText('Chris', { exact: false }))

    await waitFor(() => expect(joinAsMember).toHaveBeenCalledWith('band-c', 'Band C', '12345678', 'p2', undefined))
    expect(screen.queryByPlaceholderText('4-stelliger Code')).not.toBeInTheDocument()
  })

  it('shows an inline 4-digit code prompt for an admin member, and joins once submitted', async () => {
    const { joinAsMember } = await renderAtPicker()

    fireEvent.click(screen.getByText('Jonas', { exact: false }))
    expect(screen.getByPlaceholderText('4-stelliger Code')).toBeInTheDocument()
    expect(joinAsMember).not.toHaveBeenCalled()

    fireEvent.change(screen.getByPlaceholderText('4-stelliger Code'), { target: { value: '4711' } })
    fireEvent.click(screen.getByRole('button', { name: 'Beitreten' }))

    await waitFor(() => expect(joinAsMember).toHaveBeenCalledWith('band-c', 'Band C', '12345678', 'p3', '4711'))
  })

  it('strips non-digit characters and caps the admin code at 4 digits, disabling submit until then', async () => {
    await renderAtPicker()
    fireEvent.click(screen.getByText('Jonas', { exact: false }))

    const input = screen.getByPlaceholderText('4-stelliger Code') as HTMLInputElement
    fireEvent.change(input, { target: { value: '47-11 22' } })
    expect(input.value).toBe('4711')
    expect(screen.getByRole('button', { name: 'Beitreten' })).not.toBeDisabled()

    fireEvent.change(input, { target: { value: '47' } })
    expect(screen.getByRole('button', { name: 'Beitreten' })).toBeDisabled()
  })

  it('"Abbrechen" on the code prompt returns to the plain member list without joining', async () => {
    const { joinAsMember } = await renderAtPicker()

    fireEvent.click(screen.getByText('Jonas', { exact: false }))
    fireEvent.click(screen.getByText('Abbrechen'))

    expect(screen.queryByPlaceholderText('4-stelliger Code')).not.toBeInTheDocument()
    expect(joinAsMember).not.toHaveBeenCalled()
  })

  it('2026-09-02 third follow-up: the admin code prompt does not hint at the universal recovery code at all - that stays known only to Marco', async () => {
    await renderAtPicker()

    fireEvent.click(screen.getByText('Jonas', { exact: false }))

    expect(screen.queryByText(/letzten 4 Ziffern/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Band-Codes/)).not.toBeInTheDocument()
  })

  it('"Andere Band oder anderer Code" resets all the way back to the step 1 workspace list', async () => {
    await renderAtPicker()

    fireEvent.click(screen.getByText('Andere Band oder anderer Code'))

    expect(screen.queryByText('Wer bist du?')).not.toBeInTheDocument()
    expect(await screen.findByText('Band C')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('8-stelliger Code')).not.toBeInTheDocument()
  })

  it('calls onClose after a successful join, when opened voluntarily (#68)', async () => {
    const onClose = vi.fn()
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    const joinAsMember = vi.fn().mockResolvedValue({ id: 'band-c', name: 'Band C' })
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList), fetchRoster, joinAsMember })

    render(<JoinBandView onClose={onClose} />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))
    fireEvent.change(await screen.findByPlaceholderText('8-stelliger Code'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    await screen.findByText('Wer bist du?')

    fireEvent.click(screen.getByText('Marco', { exact: false }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('does not call onClose when the join fails', async () => {
    const onClose = vi.fn()
    const fetchRoster = vi.fn().mockResolvedValue(roster)
    const joinAsMember = vi.fn().mockResolvedValue(null)
    useWorkspaceStore.setState({ listWorkspaces: vi.fn().mockResolvedValue(workspaceList), fetchRoster, joinAsMember })

    render(<JoinBandView onClose={onClose} />)
    chooseByHand()
    fireEvent.click(await screen.findByText('Band C'))
    fireEvent.change(await screen.findByPlaceholderText('8-stelliger Code'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    await screen.findByText('Wer bist du?')

    fireEvent.click(screen.getByText('Marco', { exact: false }))

    await waitFor(() => expect(joinAsMember).toHaveBeenCalled())
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('JoinBandView - opened voluntarily with onClose (#68: joining a second band from an already-onboarded device)', () => {
  it('shows no "Abbrechen" escape hatch when opened without onClose (the forced App.tsx onboarding gate - nothing to close back to)', async () => {
    render(<JoinBandView />)
    chooseByHand()
    await screen.findByText('Band beitreten')
    expect(screen.queryByText('Abbrechen')).not.toBeInTheDocument()
  })

  it('shows an "Abbrechen" button that calls onClose when opened voluntarily', async () => {
    const onClose = vi.fn()
    render(<JoinBandView onClose={onClose} />)
    chooseByHand()
    await screen.findByText('Band beitreten')

    fireEvent.click(screen.getByText('Abbrechen'))

    expect(onClose).toHaveBeenCalled()
  })

  it('bug found live: does not render BackToWorkingBandLink at all when opened voluntarily, on a device with a second existing band - it lists every workspace *except* the active one, so it would offer to switch away from the perfectly-working active band instead of "back" to it; "Abbrechen" alone is correct here since it never touches activeWorkspaceId', async () => {
    const onClose = vi.fn()
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', password: 'pw-a' },
        { id: 'band-b', name: 'Band B', password: 'pw-b' },
      ],
      activeWorkspaceId: 'band-a',
      listWorkspaces: vi.fn().mockResolvedValue([]),
    })

    render(<JoinBandView onClose={onClose} />)
    chooseByHand()
    await screen.findByText('Band beitreten')

    expect(screen.queryByText('Zurück zu Band B')).not.toBeInTheDocument()
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('band-a')
  })

  it('does render BackToWorkingBandLink for the forced App.tsx onboarding gate (no onClose)', async () => {
    // The forced gate only ever mounts with zero known workspaces (needsJoin = !hasAnyWorkspace),
    // but BackToWorkingBandLink is a shared component also used by the other two onboarding
    // gates (RosterSetupView, ProfileRolePickerView) where it does matter - this just confirms
    // JoinBandView still renders it unconditionally when onClose is absent.
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', password: 'pw-a' },
        { id: 'band-b', name: 'Band B', password: 'pw-b' },
      ],
      activeWorkspaceId: 'band-a',
      listWorkspaces: vi.fn().mockResolvedValue([]),
    })

    render(<JoinBandView />)
    chooseByHand()

    expect(await screen.findByText('Zurück zu Band B')).toBeInTheDocument()
  })
})
