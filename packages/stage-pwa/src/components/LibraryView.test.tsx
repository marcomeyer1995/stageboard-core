import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SHOW_STATE, type Song, type Setlist } from 'shared-types'

// Every *Store.ts pulls in a real PouchDB at import time (createWorkspaceCollection et al.),
// unavailable under happy-dom - same stand-in as Dashboard.test.tsx/songVariantsDb.test.ts.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    async get() {
      throw Object.assign(new Error('missing'), { status: 404 })
    }
    async put() {
      return { ok: true, id: '', rev: '1-fake' }
    }
    async allDocs() {
      return { rows: [] }
    }
    changes() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

// LibraryView's own song-creation/deletion/selection wiring is what these tests exercise
// (#181's harmonized-with-setlists follow-up); SheetEditor's own async load pipeline is
// covered by SheetEditor.test.tsx and SongPreview's own by SongPreview.test.tsx, so both are
// stubbed out here rather than pulled in for real.
vi.mock('./SheetEditor', () => ({
  SheetEditor: ({ onBack }: { onBack: () => void }) => (
    <div>
      Song-Editor
      <button type="button" onClick={onBack}>
        Editor verlassen
      </button>
    </div>
  ),
}))
const go = vi.hoisted(() => ({ practiceFrom: vi.fn(() => true), showFrom: vi.fn(async () => true) }))
vi.mock('../lib/startFromLibrary', () => go)
vi.mock('./SongPreview', () => ({
  SongPreview: ({ songId, onEdit, onBack, go: actions = [] }: { songId: string; onEdit: () => void; onBack?: () => void; go?: { label: string; onClick: () => void; disabled?: boolean }[] }) => (
    <div>
      {actions.map((action) => (
        <button key={action.label} type="button" disabled={action.disabled} onClick={action.onClick}>
          {action.label}
        </button>
      ))}
      {onBack && (
        <button type="button" aria-label="Bibliothek" onClick={onBack}>
          ←
        </button>
      )}
      Song-Preview-{songId}
      <button type="button" onClick={onEdit}>
        Bearbeiten
      </button>
    </div>
  ),
}))

const { useSongsStore } = await import('../store/useSongsStore')
const { useSetlistsStore } = await import('../store/useSetlistsStore')
const { useDialogStore } = await import('../store/useDialogStore')
const { useAudioPinsStore } = await import('../store/useAudioPinsStore')
const { useShowStateStore } = await import('../store/useShowStateStore')
const { useShowLogStore } = await import('../store/useShowLogStore')
/** "Alle Songs" from the start page (#1101). */
const openAllSongs = () => fireEvent.click(screen.getByRole('button', { name: /^Alle Songs/ }))
const { LibraryView } = await import('./LibraryView')

function song(id: string, title: string): Song {
  return { id, title, bpm: 120, timeSignature: '4/4', clickTrackEnabled: false, chordProContent: '', timecodes: [] }
}

function setlist(id: string, name: string, createdAt: number): Setlist {
  return { id, name, entries: [], createdAt }
}

/** happy-dom's default matchMedia reports every query as matching, which is the 'pointer' lane
 * for useInputCapability.ts (confirmed live: the unstubbed render below showed the "+" button,
 * not the swipe reveal) - only the 'touch' lane needs stubbing here. */
function stubTouchLane() {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })))
}

/** Dispatches by query-string substring, same pattern SheetEditor.test.tsx's own stubViewport
 * and useIsPanelLayout.test.ts already use - independently drives useInputCapability.ts's
 * `(pointer: fine)`/`(hover: hover)` queries and useIsPanelLayout.ts's own three queries, so a
 * test can stub e.g. "touch lane, but landscape-tablet-wide" without the two axes fighting. */
function stubMedia(opts: { pointer: boolean; width1024: boolean; width768: boolean; landscape: boolean }) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      let matches = opts.pointer
      if (query.includes('1024')) matches = opts.width1024
      else if (query.includes('768')) matches = opts.width768
      else if (query.includes('landscape')) matches = opts.landscape
      return { matches, addEventListener: () => {}, removeEventListener: () => {} }
    }),
  )
}

describe('LibraryView', () => {
  beforeEach(() => {
    useSongsStore.setState({
      songs: [song('c', 'Charlie'), song('a', 'Alpha'), song('b', 'Bravo')],
    })
    useSetlistsStore.setState({
      setlists: [setlist('old', 'Older Gig', 1000), setlist('new', 'Newer Gig', 2000)],
    })
  })

  it('start page: "Alle Songs" first, then the setlists by gig date; inside "Alle Songs" the songs alphabetically (#1101)', () => {
    render(<LibraryView />)
    const order = (names: string[]) => names.map((n) => screen.getAllByRole('button').findIndex((el) => el.textContent?.startsWith(n)))
    const [all, newer, older] = order(['Alle Songs', 'Newer Gig', 'Older Gig'])
    expect(all).toBeGreaterThanOrEqual(0)
    expect(all).toBeLessThan(newer)
    expect(newer).toBeLessThan(older)
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument()

    openAllSongs()
    const [alpha, bravo, charlie] = order(['Alpha', 'Bravo', 'Charlie'])
    expect(alpha).toBeLessThan(bravo)
    expect(bravo).toBeLessThan(charlie)
  })

  it('songs of the active setlist get a quiet setlist icon; only the loaded one gets the yellow outline and "Aktuell" (2026-10-20)', () => {
    useSetlistsStore.setState({
      setlists: [{ ...setlist('new', 'Newer Gig', 2000), entries: [{ id: 'e1', songId: 'b', variantId: null, trackId: null }, { id: 'e2', songId: 'c', variantId: null, trackId: null }] }],
    })
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: 'new', activeEntryId: 'e2' } })
    render(<LibraryView />)
    openAllSongs()
    const row = (name: string) => screen.getByText(name).closest('div.relative') as HTMLElement
    expect(within(row('Bravo')).getByRole('img', { name: 'In der aktiven Setlist' })).toBeInTheDocument()
    expect(within(row('Charlie')).getByRole('img', { name: 'In der aktiven Setlist' })).toBeInTheDocument()
    expect(within(row('Alpha')).queryByRole('img', { name: 'In der aktiven Setlist' })).not.toBeInTheDocument()
    expect(row('Bravo')).not.toHaveClass('outline-accent')
    expect(row('Charlie')).toHaveClass('outline-accent')
    expect(row('Alpha')).not.toHaveClass('outline-accent')
    expect(within(row('Charlie')).getByText('Aktuell')).toBeInTheDocument()
    expect(within(row('Bravo')).queryByText('Aktuell')).not.toBeInTheDocument()
    useShowStateStore.setState({ state: DEFAULT_SHOW_STATE })
  })

  it('without an active setlist the loaded song alone gets outline and "Aktuell"', () => {
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: null, activeEntryId: 'b' } })
    render(<LibraryView />)
    openAllSongs()
    const row = (name: string) => screen.getByText(name).closest('div.relative') as HTMLElement
    expect(row('Bravo')).toHaveClass('outline-accent')
    expect(within(row('Bravo')).getByText('Aktuell')).toBeInTheDocument()
    expect(row('Alpha')).not.toHaveClass('outline-accent')
    useShowStateStore.setState({ state: DEFAULT_SHOW_STATE })
  })

  it('sorting: songs by artist inside "Alle Songs", setlists by name on the start page; the choice is remembered', () => {
    localStorage.removeItem('stageboard-library-sort')
    useSongsStore.setState({ songs: [song('c', 'Charlie'), { ...song('a', 'Alpha'), artist: 'Zappa' }, { ...song('b', 'Bravo'), artist: 'Abba' }] })
    const { unmount } = render(<LibraryView />)
    fireEvent.click(screen.getByRole('radio', { name: 'Name' }))
    const names = screen.getAllByRole('button').map((el) => el.textContent ?? '').filter((t) => /Gig/.test(t))
    expect(names[0]).toMatch(/^Newer/)
    expect(names[1]).toMatch(/^Older/)
    openAllSongs()
    fireEvent.click(screen.getByRole('radio', { name: 'Interpret' }))
    const titles = () => screen.getAllByRole('button').map((el) => el.textContent ?? '').filter((t) => /^(Alpha|Bravo|Charlie)/.test(t))
    expect([...new Set(titles().map((t) => t.slice(0, 5)))]).toEqual(['Bravo', 'Alpha', 'Charl'])
    unmount()
    render(<LibraryView />)
    expect(screen.getByRole('radio', { name: 'Name ↑' })).toHaveAttribute('aria-checked', 'true')
    openAllSongs()
    expect(screen.getByRole('radio', { name: 'Interpret ↑' })).toHaveAttribute('aria-checked', 'true')
    localStorage.removeItem('stageboard-library-sort')
  })

  it('post-show reports live in their setlist; older ones without a setlist get one quiet entry (#1101)', () => {
    const t0 = new Date('2026-09-27T20:00:00').getTime()
    useShowLogStore.setState({
      events: [
        { id: 'start', showId: 'gig', type: 'show-started', at: t0, setlistId: 'new' },
        { id: 's1', showId: 'gig', type: 'song-played', at: t0 + 1000, endedAt: t0 + 201_000, songId: 'a', songTitle: 'Highway to Hell', activeMs: 200_000 },
        { id: 'start2', showId: 'old', type: 'show-started', at: t0 - 86_400_000 },
        { id: 's2', showId: 'old', type: 'song-played', at: t0 - 86_399_000, endedAt: t0 - 86_299_000, songId: 'b', songTitle: 'TNT', activeMs: 100_000 },
      ],
    } as never)
    render(<LibraryView />)
    fireEvent.click(screen.getByRole('button', { name: /^Newer Gig/ }))
    expect(screen.getByRole('heading', { name: 'Gespielt' })).toBeInTheDocument()
    fireEvent.click(screen.getByText(/1 Song · 3:20 gespielt/))
    expect(screen.getByText('Highway to Hell')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nachberichte ohne Setlist (1)' }))
    fireEvent.click(screen.getAllByText(/1 Song · 1:40 gespielt/)[0])
    expect(screen.getByText('TNT')).toBeInTheDocument()
    useShowLogStore.setState({ events: [] } as never)
  })

  it('sorting by "Geübt" shows the period it counts right there (moved out of System)', () => {
    localStorage.removeItem('stageboard-library-sort')
    render(<LibraryView />)
    openAllSongs()
    expect(screen.queryByRole('radiogroup', { name: 'Geübt zählt die letzten' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Geübt' }))
    expect(screen.getByRole('radiogroup', { name: 'Geübt zählt die letzten' })).toBeInTheDocument()
    localStorage.removeItem('stageboard-library-sort')
  })

  it('leaving a setlist with unsaved changes asks first - "Weiter bearbeiten" keeps the editor', async () => {
    const askUnsaved = vi.fn<() => Promise<'save' | 'discard' | null>>(async () => null)
    useDialogStore.setState({ askUnsaved })
    render(<LibraryView />)
    const row = (name: string) => screen.getAllByRole('button').find((el) => el.textContent?.startsWith(name))!
    fireEvent.click(row('Newer Gig'))
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Umbenannt' } })

    fireEvent.click(row('Older Gig'))
    await waitFor(() => expect(askUnsaved).toHaveBeenCalled())
    expect(screen.getByLabelText('Name')).toHaveValue('Umbenannt')

    askUnsaved.mockResolvedValue('discard')
    fireEvent.click(row('Older Gig'))
    expect(await screen.findByRole('heading', { name: /Older Gig/ })).toBeInTheDocument()
  })

  it('first tap ↑ ascending, tapping again ↓ descending, and back', () => {
    localStorage.removeItem('stageboard-library-sort')
    render(<LibraryView />)
    openAllSongs()
    const first = () => [...new Set(screen.getAllByRole('button').map((el) => el.textContent ?? '').filter((t) => /^(Alpha|Bravo|Charlie)/.test(t)))][0]
    expect(first()).toMatch(/^Alpha/)
    expect(screen.getByRole('radio', { name: 'Titel ↑' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'Titel ↑' }))
    expect(screen.getByRole('radio', { name: 'Titel ↓' })).toHaveAttribute('aria-checked', 'true')
    expect(first()).toMatch(/^Charlie/)
    fireEvent.click(screen.getByRole('radio', { name: 'Titel ↓' }))
    expect(first()).toMatch(/^Alpha/)
    localStorage.removeItem('stageboard-library-sort')
  })

  it('"Setlist" stays but is greyed out without an active setlist; a tap explains, the list sorts by title (#1157)', () => {
    localStorage.setItem('stageboard-library-sort', JSON.stringify({ setlists: { by: 'performance', reversed: false }, songs: { by: 'setlist', reversed: false } }))
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: null } })
    const alert = vi.fn(async () => {})
    useDialogStore.setState({ alert })
    render(<LibraryView />)
    openAllSongs()
    const setlist = screen.getByRole('radio', { name: 'Setlist' })
    expect(setlist).toHaveAttribute('aria-disabled', 'true')
    expect(setlist).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('radio', { name: 'Titel ↑' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(setlist)
    expect(alert).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('radio', { name: 'Titel ↑' })).toHaveAttribute('aria-checked', 'true')
    localStorage.removeItem('stageboard-library-sort')
  })

  it('the start page\'s search finds setlists and songs; a song found opens below "Alle Songs" (#1101)', () => {
    render(<LibraryView />)
    fireEvent.change(screen.getByPlaceholderText('Setlists und Songs durchsuchen…'), { target: { value: 'av' } })
    expect(screen.queryByText(/Newer Gig/)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Songs' })).toBeInTheDocument()
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Bravo' }))
    expect(screen.getByText('Song-Preview-b')).toBeInTheDocument()
  })

  it('"Neue Setlist" below the list opens one dialog with name and optional songs; picked songs become the entries (#183)', async () => {
    const saveSetlist = vi.fn(async () => {})
    useSetlistsStore.setState({ saveSetlist })
    render(<LibraryView />)

    fireEvent.click(screen.getByRole('button', { name: 'Neue Setlist' }))
    const dialog = screen.getByRole('dialog', { name: 'Neue Setlist' })
    fireEvent.change(within(dialog).getByLabelText('Name der neuen Setlist'), { target: { value: 'Sommerfest' } })
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Alpha/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Anlegen' }))

    await waitFor(() =>
      expect(saveSetlist).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Sommerfest', entries: [expect.objectContaining({ songId: 'a', variantId: null, trackId: null })] }),
      ),
    )
    expect(screen.queryByRole('dialog', { name: 'Neue Setlist' })).not.toBeInTheDocument()
  })

  it('"Neuer Song" below the list opens the guided new-song flow; nothing is saved before its last step (#182)', async () => {
    // saveSong is spied via setState rather than asserted through `songs` afterward - the mocked
    // PouchDB's changes() feed is a no-op stub, so the store's `songs` never refreshes here.
    const saveSong = vi.fn(async () => {})
    useSongsStore.setState({ saveSong })
    render(<LibraryView />)
    openAllSongs()

    fireEvent.click(screen.getByRole('button', { name: 'Neuer Song' }))
    const wizard = screen.getByRole('dialog', { name: 'Neuer Song' })
    fireEvent.change(within(wizard).getByLabelText('Titel'), { target: { value: 'Wonderwall' } })
    fireEvent.click(within(wizard).getByRole('button', { name: 'Weiter' }))
    fireEvent.click(within(wizard).getByRole('button', { name: /Leer beginnen/ }))
    expect(saveSong).not.toHaveBeenCalled()
    fireEvent.click(within(wizard).getByRole('button', { name: 'Song anlegen' }))

    await screen.findByText('Song-Editor')
    expect(saveSong).toHaveBeenCalledWith(expect.objectContaining({ title: 'Wonderwall', bpm: 120, timeSignature: '4/4' }))
  })

  it('highlights the selected song row, same as a selected setlist', () => {
    render(<LibraryView />)
    openAllSongs()
    const alphaRow = screen.getByText('Alpha').parentElement!
    expect(alphaRow).not.toHaveClass('bg-accent')

    fireEvent.click(screen.getByText('Alpha'))
    // Wide, the songs move to the left beside the open song (#1101) - the row is drawn anew there.
    expect(screen.getByText('Alpha').parentElement).toHaveClass('bg-accent')
  })

  it('clicking an already-selected song again deselects it and closes the preview', () => {
    render(<LibraryView />)
    openAllSongs()
    fireEvent.click(screen.getByText('Alpha'))
    expect(screen.getByText('Song-Preview-a')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Alpha'))
    expect(screen.queryByText('Song-Preview-a')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Alle Songs' })).toBeInTheDocument()
  })

  it('clicking an already-selected setlist again deselects it, same toggle as a song', () => {
    render(<LibraryView />)
    const placeholder = 'Wähle links eine Setlist oder „Alle Songs“.'
    const newerButton = screen.getByRole('button', { name: /Newer Gig/ })

    fireEvent.click(newerButton)
    expect(newerButton).toHaveClass('bg-accent')
    expect(screen.queryByText(placeholder)).not.toBeInTheDocument()

    fireEvent.click(newerButton)
    expect(newerButton).not.toHaveClass('bg-accent')
    expect(screen.getByText(placeholder)).toBeInTheDocument()
  })

  it('clicking an existing song shows its preview first, not the editor directly - unlike "+ Neu"', () => {
    render(<LibraryView />)
    openAllSongs()
    fireEvent.click(screen.getByText('Alpha'))

    expect(screen.getByText('Song-Preview-a')).toBeInTheDocument()
    expect(screen.queryByText('Song-Editor')).not.toBeInTheDocument()
  })

  it('the preview\'s "Bearbeiten" button is what actually opens the editor', () => {
    render(<LibraryView />)
    openAllSongs()
    fireEvent.click(screen.getByText('Alpha'))
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))

    expect(screen.getByText('Song-Editor')).toBeInTheDocument()
  })

  it('a song row\'s ⋯ menu deletes it after confirming - same pattern as a setlist', async () => {
    const remove = vi.fn(async () => {})
    useDialogStore.setState({ confirm: async () => true })
    useSongsStore.setState({ remove })
    render(<LibraryView />)
    openAllSongs()

    const row = screen.getByText('Alpha').closest('li')!
    fireEvent.click(within(row).getByTitle('Menü öffnen'))
    fireEvent.click(await screen.findByRole('button', { name: 'Löschen' }))

    // handleDeleteSong is async (awaits the mocked confirm() first) - the click above only
    // starts it.
    await waitFor(() => expect(remove).toHaveBeenCalledWith('a'))
  })

  it('has no standalone 📌 button - Pin lives in the ⋯ menu, labeled by current state', () => {
    useAudioPinsStore.setState({ byWorkspace: { '': ['a'] } })
    render(<LibraryView />)
    openAllSongs()

    expect(screen.queryByText('📌')).not.toBeInTheDocument()

    const alphaRow = screen.getByText('Alpha').closest('li')!
    fireEvent.click(within(alphaRow).getByTitle('Menü öffnen'))
    expect(screen.getByRole('button', { name: 'Offline-Pin entfernen' })).toBeInTheDocument()
  })

  it('a row\'s ⋯ menu toggles the pin', () => {
    const togglePin = vi.fn()
    useAudioPinsStore.setState({ togglePin })
    render(<LibraryView />)
    openAllSongs()

    const bravoRow = screen.getByText('Bravo').closest('li')!
    fireEvent.click(within(bravoRow).getByTitle('Menü öffnen'))
    fireEvent.click(screen.getByRole('button', { name: 'Offline anheften' }))

    expect(togglePin).toHaveBeenCalledWith('', 'b')
  })
})

describe('LibraryView - "+" vs. swipe-to-add, gated by input capability', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('touch lane: swipe reveal present, no "+" button', () => {
    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()

    const row = screen.getByText('Alpha').closest('li')!
    expect(within(row).getByText('+ Zur aktiven Setlist')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /Zur aktiven Setlist hinzufügen|Keine aktive Setlist/ })).not.toBeInTheDocument()
  })

  it('a song already in the active setlist: the swipe strip says it takes it out; the ⋯ menu removes its last entry, never the loaded one', async () => {
    const before = useSetlistsStore.getState()
    const saveSetlist = vi.fn()
    const gig = {
      ...setlist('new', 'Newer Gig', 2000),
      entries: [
        { id: 'e1', songId: 'b', variantId: null, trackId: null },
        { id: 'e2', songId: 'b', variantId: null, trackId: null },
        { id: 'e3', songId: 'c', variantId: null, trackId: null },
      ],
    }
    useSetlistsStore.setState({ setlists: [gig], saveSetlist })
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: 'new', activeEntryId: 'e3' } })

    stubTouchLane()
    const { unmount } = render(<LibraryView />)
    openAllSongs()
    expect(within(screen.getByText('Bravo').closest('li')!).getByText('− Aus aktiver Setlist')).toBeInTheDocument()
    expect(within(screen.getByText('Alpha').closest('li')!).getByText('+ Zur aktiven Setlist')).toBeInTheDocument()
    unmount()
    vi.unstubAllGlobals()

    render(<LibraryView />) // pointer lane: the same through the ⋯ menu
    openAllSongs()
    fireEvent.contextMenu(screen.getByText('Bravo').closest('div.relative')!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aus aktiver Setlist entfernen' }))
    await waitFor(() => expect(saveSetlist).toHaveBeenCalledWith(expect.objectContaining({ entries: [gig.entries[0], gig.entries[2]] })))

    // Charlie is loaded right now - it stays, with a hint.
    saveSetlist.mockClear()
    fireEvent.contextMenu(screen.getByText('Charlie').closest('div.relative')!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Aus aktiver Setlist entfernen' }))
    expect(saveSetlist).not.toHaveBeenCalled()
    expect(await screen.findByText('Gerade geladen - erst weiterschalten')).toBeInTheDocument()
    useShowStateStore.setState({ state: DEFAULT_SHOW_STATE })
    useSetlistsStore.setState({ setlists: before.setlists, saveSetlist: before.saveSetlist })
  })

  it('in Solo Üben the practised setlist counts, not the band\'s Gig setlist (#449)', async () => {
    const { useAppModeStore } = await import('../store/useAppModeStore')
    const { usePracticeStateStore } = await import('../store/usePracticeStateStore')
    const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
    const before = useSetlistsStore.getState()
    const saveSetlist = vi.fn()
    const gig = { ...setlist('gig', 'Gig', 2000), entries: [{ id: 'g1', songId: 'b', variantId: null, trackId: null }] }
    const practised = { ...setlist('prac', 'Üben', 1000), entries: [{ id: 'p1', songId: 'c', variantId: null, trackId: null }] }
    useSetlistsStore.setState({ setlists: [gig, practised], saveSetlist })
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: 'gig' } })
    const workspaceId = useWorkspaceStore.getState().activeWorkspaceId
    usePracticeStateStore.setState({ byWorkspace: { ...usePracticeStateStore.getState().byWorkspace, [workspaceId]: { ...usePracticeStateStore.getState().get(workspaceId), activeSetlistId: 'prac', activeEntryId: null } } })
    useAppModeStore.setState({ mode: 'practice' })

    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()
    // Charlie is in the practised setlist, Bravo only in the Gig one.
    expect(within(screen.getByText('Charlie').closest('li')!).getByText('− Aus aktiver Setlist')).toBeInTheDocument()
    expect(within(screen.getByText('Bravo').closest('li')!).getByText('+ Zur aktiven Setlist')).toBeInTheDocument()

    useAppModeStore.setState({ mode: 'gig' })
    useShowStateStore.setState({ state: DEFAULT_SHOW_STATE })
    useSetlistsStore.setState({ setlists: before.setlists, saveSetlist: before.saveSetlist })
  })

  it('pointer lane (happy-dom default): "+" button present, no swipe reveal', () => {
    render(<LibraryView />)
    openAllSongs()

    const row = screen.getByText('Alpha').closest('li')!
    expect(within(row).queryByText('+ Zur aktiven Setlist')).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: /Zur aktiven Setlist hinzufügen|Keine aktive Setlist/ })).toBeInTheDocument()
  })

  it('dragging itself is disabled in the pointer lane, not just the swipe fallback', () => {
    render(<LibraryView />)
    openAllSongs()
    // dnd-kit reflects a disabled useDraggable via aria-disabled on the draggable node - the
    // whole row surface (parent of the title button), not just the title text itself, since
    // the entire row is the swipe/drag target, not only its text.
    expect(screen.getByText('Alpha').parentElement).toHaveAttribute('aria-disabled', 'true')
  })

  it('dragging stays enabled in the touch lane', () => {
    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()
    expect(screen.getByText('Alpha').parentElement).toHaveAttribute('aria-disabled', 'false')
  })

  it('the whole row is the swipe target, not just the title text (regression: used to be text-only)', () => {
    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()

    const titleButton = screen.getByText('Alpha')
    // dnd-kit only stamps 'aria-roledescription' onto the actual draggable node - the row
    // surface wrapping the title, not the title button itself.
    expect(titleButton).not.toHaveAttribute('aria-roledescription')
    expect(titleButton.parentElement).toHaveAttribute('aria-roledescription', 'draggable')
  })
})

describe('LibraryView - two-pane breakpoint moved to landscape-tablet-wide, not just lg (#178)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const placeholder = 'Wähle links eine Setlist oder „Alle Songs“.'

  it('narrow portrait: the right pane stays hidden until something is selected', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    render(<LibraryView />)

    expect(screen.getByText(placeholder).parentElement).toHaveClass('hidden')
  })

  it('landscape tablet (touch, below 1024px but past the landscape threshold): both panes visible with nothing selected yet', () => {
    stubMedia({ pointer: false, width1024: false, width768: true, landscape: true })
    render(<LibraryView />)

    expect(screen.getByText(placeholder).parentElement).not.toHaveClass('hidden')
    expect(screen.getByText(placeholder).parentElement).toHaveClass('flex')
  })

  it('panel mode has no "← Bibliothek" back button once something is selected - the list stays beside it', () => {
    stubMedia({ pointer: false, width1024: false, width768: true, landscape: true })
    render(<LibraryView />)

    fireEvent.click(screen.getByRole('button', { name: /^Newer Gig/ }))
    expect(screen.queryByRole('button', { name: 'Zurück' })).not.toBeInTheDocument()
  })

  it('narrow portrait still shows the "← Bibliothek" back button once something is selected', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    render(<LibraryView />)

    fireEvent.click(screen.getByRole('button', { name: /^Newer Gig/ }))
    // ← at the start of the title row (2026-10-29), not a row of its own.
    expect(screen.getByRole('button', { name: 'Zurück' })).toBeInTheDocument()
  })
})

describe('LibraryView - pointer-lane context menu & keyboard nav (#178)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    // A truthy activeSetlist (useQueue -> computeQueue) for "Zur aktiven Setlist hinzufügen"
    // to have somewhere real to add to.
    useShowStateStore.setState({ state: { ...DEFAULT_SHOW_STATE, activeSetlistId: 'old' } })
    // Zustand state isn't reset between tests in this file - an earlier describe block pins
    // 'a' (Alpha) and leaves it that way, which would otherwise flip the menu's pin-toggle
    // label out from under this block's own "Offline anheften" assertions.
    useAudioPinsStore.setState({ byWorkspace: {} })
    // This block's own "suppressed while a dialog is open" test sets a request and never
    // clears it - without this, every test declared after it would inherit dialogOpen: true.
    useDialogStore.setState({ request: null })
  })

  it('right-click on a song row (pointer lane) opens a context menu with all four actions', () => {
    render(<LibraryView />)
    openAllSongs()

    fireEvent.contextMenu(screen.getByText('Alpha'))

    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zur aktiven Setlist hinzufügen' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Duplizieren' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Offline anheften' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Löschen' })).toBeInTheDocument()
  })

  it('right-click does nothing in the touch lane - no menu, native behavior untouched', () => {
    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()

    fireEvent.contextMenu(screen.getByText('Alpha'))

    expect(screen.queryByRole('button', { name: 'Zur aktiven Setlist hinzufügen' })).not.toBeInTheDocument()
  })

  it('"Zur aktiven Setlist hinzufügen" from the context menu adds the song to the active setlist', async () => {
    const saveSetlist = vi.fn(async () => {})
    useSetlistsStore.setState({ saveSetlist })
    render(<LibraryView />)
    openAllSongs()

    fireEvent.contextMenu(screen.getByText('Alpha'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zur aktiven Setlist hinzufügen' }))

    await waitFor(() =>
      expect(saveSetlist).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'old', entries: [expect.objectContaining({ songId: 'a' })] }),
      ),
    )
  })

  it('"Duplizieren" from the context menu prompts for a title and duplicates the song', async () => {
    const duplicateSong = vi.fn(async () => null)
    useDialogStore.setState({ promptText: async () => 'Alpha (Kopie)' })
    useSongsStore.setState({ duplicateSong })
    render(<LibraryView />)
    openAllSongs()

    fireEvent.contextMenu(screen.getByText('Alpha'))
    fireEvent.click(screen.getByRole('button', { name: 'Duplizieren' }))

    await waitFor(() => expect(duplicateSong).toHaveBeenCalledWith('a', 'Alpha (Kopie)'))
  })

  it('ArrowDown moves keyboard focus through the list on screen, Enter opens the focused song', () => {
    render(<LibraryView />)
    openAllSongs()

    // Alle Songs, alphabetically (Alpha, Bravo, Charlie) - the first ArrowDown lands on Alpha.
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })

    expect(screen.getByText('Song-Preview-a')).toBeInTheDocument()
  })

  it('ArrowUp moves focus back up the list', () => {
    render(<LibraryView />)

    fireEvent.keyDown(window, { key: 'ArrowDown' }) // Newer Gig
    fireEvent.keyDown(window, { key: 'ArrowDown' }) // Older Gig
    fireEvent.keyDown(window, { key: 'ArrowUp' }) // back to Newer Gig
    fireEvent.keyDown(window, { key: 'Enter' })

    expect(screen.getByRole('button', { name: /^Newer Gig/ })).toHaveClass('bg-accent')
  })

  it('keyboard navigation does nothing in the touch lane', () => {
    stubTouchLane()
    render(<LibraryView />)
    openAllSongs()

    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })

    expect(screen.queryByText('Song-Preview-a')).not.toBeInTheDocument()
  })

  it('keyboard navigation is suppressed while a dialog is open', () => {
    useDialogStore.setState({
      request: { kind: 'confirm', title: 'x', confirmLabel: 'OK', danger: false, resolve: () => {} },
    })
    render(<LibraryView />)
    openAllSongs()

    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'Enter' })

    expect(screen.queryByText('Song-Preview-a')).not.toBeInTheDocument()
  })

  it('Ctrl+F focuses the search box', () => {
    render(<LibraryView />)

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true })

    expect(screen.getByRole('textbox', { name: 'Suche' })).toHaveFocus()
  })
})

describe('LibraryView - a path through the Bibliothek, Back goes up one level (#1100)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    useSongsStore.setState({ songs: [song('a', 'Alpha'), song('b', 'Bravo')] })
    useSetlistsStore.setState({
      setlists: [
        {
          ...setlist('gig', 'Sommerfest', 1000),
          entries: [
            { id: 'e1', songId: 'a', variantId: null, trackId: null },
            { id: 'e2', songId: 'b', variantId: null, trackId: null },
          ],
        },
      ],
    })
  })

  it('phone: a song opened from a setlist goes back to that setlist, not to the lists', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    render(<LibraryView />)

    fireEvent.click(screen.getByText(/Sommerfest/))
    expect(screen.getByRole('navigation', { name: 'Pfad' })).toHaveTextContent('Bibliothek')
    fireEvent.click(screen.getByText('Bravo'))
    expect(screen.getByText('Song-Preview-b')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Bibliothek' }))
    expect(screen.getByRole('heading', { name: /Sommerfest/ })).toBeInTheDocument()
    expect(screen.queryByText('Song-Preview-b')).not.toBeInTheDocument()
  })

  it('wide: with a song opened from a setlist, the setlist\'s running order is on the left with the song marked', () => {
    stubMedia({ pointer: false, width1024: false, width768: true, landscape: true })
    render(<LibraryView />)

    fireEvent.click(screen.getByText(/Sommerfest/))
    // The setlist on the right, the start page stays on the left.
    expect(screen.getByRole('button', { name: /^Alle Songs/ })).toBeInTheDocument()
    fireEvent.click(screen.getByText('Alpha'))

    expect(screen.queryByRole('button', { name: /^Alle Songs/ })).not.toBeInTheDocument()
    expect(screen.getByText('Song-Preview-a')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Alpha/ })).toHaveAttribute('aria-current', 'true')

    // Another song of the setlist switches right there.
    fireEvent.click(screen.getByRole('button', { name: /Bravo/ }))
    expect(screen.getByText('Song-Preview-b')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Bravo/ })).toHaveAttribute('aria-current', 'true')
  })

  it('Back from the editor lands on the song\'s preview', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    render(<LibraryView />)

    fireEvent.click(screen.getByText(/Sommerfest/))
    fireEvent.click(screen.getByText('Alpha'))
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }))
    expect(screen.getByText('Song-Editor')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Editor verlassen' }))
    expect(screen.getByText('Song-Preview-a')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Bibliothek' }))
    expect(screen.getByRole('heading', { name: /Sommerfest/ })).toBeInTheDocument()
  })

  it('a song in a setlist: "Üben" practises that setlist from this song, "Auftritt ab hier" plays it from there; both go to the Boards (#1102)', async () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    useShowStateStore.setState({ isMaster: true })
    const onGoToBoards = vi.fn()
    render(<LibraryView onGoToBoards={onGoToBoards} />)

    fireEvent.click(screen.getByText(/Sommerfest/))
    fireEvent.click(screen.getByText('Bravo'))
    fireEvent.click(screen.getByRole('button', { name: 'Üben' }))
    expect(go.practiceFrom).toHaveBeenCalledWith('gig', 'e2', null)
    expect(onGoToBoards).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Auftritt ab hier' }))
    await waitFor(() => expect(onGoToBoards).toHaveBeenCalledTimes(2))
    expect(go.showFrom).toHaveBeenCalledWith('gig', 'e2')
  })

  it('a song in "Alle Songs": only "Üben" - the whole catalog in the list\'s order, on this song (#1102)', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    render(<LibraryView />)

    openAllSongs()
    fireEvent.click(screen.getByText('Bravo'))
    expect(screen.queryByRole('button', { name: /Auftritt/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Üben' }))
    expect(go.practiceFrom).toHaveBeenCalledWith(null, 'b', ['a', 'b'])
  })

  it('a setlist: "Üben" and "Auftritt" from its first song; "Auftritt" only for the master (#1102)', () => {
    stubMedia({ pointer: false, width1024: false, width768: false, landscape: false })
    useShowStateStore.setState({ isMaster: false })
    render(<LibraryView />)

    fireEvent.click(screen.getByText(/Sommerfest/))
    expect(screen.getByRole('button', { name: 'Auftritt' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Üben' }))
    expect(go.practiceFrom).toHaveBeenLastCalledWith('gig', null, null)
  })
})

