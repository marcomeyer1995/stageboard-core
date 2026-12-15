import i18n from '../i18n'
import {
  DndContext,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers'
import { CSS } from '@dnd-kit/utilities'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_REHEARSAL_WINDOW, isSongEntry, type RehearsalWindow, type Setlist, type Song, type SongVariant } from 'shared-types'
import { clampSwipe } from '../lib/clampSwipe'
import { randomId } from '../lib/id'
import { useQueue } from '../lib/queue'
import { useInputCapability } from '../lib/useInputCapability'
import { useIsPanelLayout } from '../lib/useIsPanelLayout'
import { useAudioPinsStore } from '../store/useAudioPinsStore'
import { useDialogStore } from '../store/useDialogStore'
import { useSetlistsStore } from '../store/useSetlistsStore'
import { useSongsStore } from '../store/useSongsStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { OverflowMenu, type OverflowMenuAction } from './OverflowMenu'
import { countShowsWithContent, ShowDetail, ShowList, useShows, type ShowGroup } from './PostShowReport'
import { PracticeWindowSettings, RehearsalWindowSettings } from './LibrarySettings'
import { SetlistDetail } from './SetlistDetail'
import { SheetEditor } from './SheetEditor'
import { SongPreview } from './SongPreview'
import { useBackHandler } from '../lib/backNavigation'
import { confirmLeave, hasUnsavedChanges } from '../lib/unsavedChanges'
import { changeSetlistDraft } from '../lib/setlistDrafts'
import { Icon } from './Icon'
import { AddRow, Badge, Segmented, Button, PageHeader, type Crumb, type MenuAction, type PageAction } from './ui'
import { practiceFrom, showFrom } from '../lib/startFromLibrary'
import { useShowStateStore } from '../store/useShowStateStore'
import { useAppModeStore } from '../store/useAppModeStore'
import { SetlistEntryList } from './SetlistPreview'
import { INPUT } from './ui/styles'
import { NewSetlistDialog } from './NewSetlistDialog'
import { NewSongWizard } from './NewSongWizard'
import { putVariant } from '../lib/songVariantsDb'
import { useShowModeCore } from '../lib/showMode'
import { practiceStats, rehearsalStats, sortLabel, type PlayCount, SETLIST_SORT_LABEL, SONG_SORT_LABEL, sortSetlists, sortSongs, type SetlistSort, type SongSort } from '../lib/librarySort'
import { usePracticeLogStore } from '../store/usePracticeLogStore'
import { useShowLogStore } from '../store/useShowLogStore'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useLibraryPrefsStore } from '../store/useLibraryPrefsStore'
import { useActiveProfile } from '../lib/useActiveProfile'
import { useVisibleSetlists, useVisibleSongs } from '../lib/visibleCatalog'
import { useTranslation } from 'react-i18next'

/** One level of the path through the Bibliothek (#1100), outermost first: e.g. a setlist, a song
 * opened from it, that song's editor. A song opened from a setlist remembers its entry - the same
 * song can stand in a setlist twice. */
type Level =
  | { type: 'setlist'; id: string }
  | { type: 'song'; songId: string; variantId: string | null; entryId?: string }
  | { type: 'edit'; songId: string; variantId: string | null; fresh?: boolean }
  | { type: 'show'; id: string }
  // "Alle Songs" (#1101): the whole catalog, the fixed first entry of the start page.
  | { type: 'allSongs' }
  // Older post-show reports that know no setlist (from before #1101, Rig-Checks).
  | { type: 'reports' }

function sameLevel(a: Level | undefined, b: Level): boolean {
  if (!a || a.type !== b.type) return false
  if (a.type === 'song' && b.type === 'song') return a.songId === b.songId && a.variantId === b.variantId && a.entryId === b.entryId
  if ((a.type === 'setlist' || a.type === 'show') && (b.type === 'setlist' || b.type === 'show')) return a.id === b.id
  return a.type === 'allSongs' || a.type === 'reports'
}

const SORT_KEY = 'stageboard-library-sort'
interface LibrarySortChoice {
  // reversed = descending (↓), the second tap.
  setlists: { by: SetlistSort; reversed: boolean }
  songs: { by: SongSort; reversed: boolean }
}
/** The sort per tab this device last chose (a convenience - the defaults when storage fails). */
function readSort(): LibrarySortChoice {
  const fallback: LibrarySortChoice = { setlists: { by: 'performance', reversed: false }, songs: { by: 'title', reversed: false } }
  try {
    const raw = JSON.parse(localStorage.getItem(SORT_KEY) ?? '{}') as Partial<LibrarySortChoice>
    return {
      setlists: raw.setlists && raw.setlists.by in SETLIST_SORT_LABEL ? { by: raw.setlists.by, reversed: raw.setlists.reversed === true } : fallback.setlists,
      songs: raw.songs && raw.songs.by in SONG_SORT_LABEL ? { by: raw.songs.by, reversed: raw.songs.reversed === true } : fallback.songs,
    }
  } catch {
    return fallback
  }
}

/** "2026-12-24" → "24.12.2026". */
function formatGigDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(i18n.language, { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** "heute / gestern / vor 12 Tagen". */
function ago(at: number): string {
  const days = Math.floor((Date.now() - at) / 86_400_000)
  return days <= 0 ? i18n.t('library:ago.today') : days === 1 ? i18n.t('library:ago.yesterday') : i18n.t('library:ago.days', { count: days })
}

/** "30 Tagen" / "den letzten 5 Shows" - the period in "2× in …". */
function windowText(window: RehearsalWindow): string {
  return window.kind === 'days' ? i18n.t('library:window.days', { count: window.days }) : i18n.t('library:window.shows', { count: window.shows })
}

/** While sorting by Geübt / Geprobt: "2× in 30 Tagen · zuletzt vor 3 Tagen", or "nie geübt". */
function playNote(stat: PlayCount | undefined, period: string, kind: 'practiced' | 'rehearsed'): string {
  if (!stat || stat.last === 0) return i18n.t(`library:never.${kind}`)
  return i18n.t('library:playNote', { count: stat.count, period, ago: ago(stat.last) })
}

/** How far right a song has to travel, with nowhere to drop, before it counts as a swipe
 * rather than an aborted drag - well past the sensor's own activation distance, and
 * comfortably under `clampSwipe`'s own ceiling (half a row's width, always far more than
 * 90px on any real row) since `event.delta` in onDragEnd is itself post-modifier. */
const SWIPE_THRESHOLD_PX = 90
const SETLIST_DROPZONE_ID = 'library-setlist-dropzone'

function songEntry(songId: string) {
  return { id: randomId(), songId, variantId: null as string | null, trackId: null as string | null }
}

interface DraggableSongRowProps {
  /** Extra info after the artist - e.g. when it was last practised, while sorting by that. */
  note?: string
  /** In the active setlist (not the no-setlist fallback) - then a swipe takes it out again. */
  inActiveSetlist?: boolean
  onRemoveFromActiveSetlist?: () => void
  /** The song currently loaded in the show - the "Aktuell" badge. */
  current?: boolean
  song: Song
  onClick: () => void
  /** Same selected-state treatment the Setlists list already has (Marco: "why is the setlist
   * highlighted after clicking, but the song not?" - it simply never got one). */
  selected: boolean
  /** True only in the pointer/mouse lane (Marco, explicit request) - the "+" button and the
   * swipe gesture below are two ways to do the same thing, and each only makes sense for one
   * input type: dragging/swiping is natural on touch but awkward with a mouse, while a mouse
   * user has no reason to reach for an ambiguous drag gesture when a precise click is right
   * there. `null` (not `showAddButton=false` with a disabled button) means no setlist is
   * active right now - disables the button instead of hiding it (same "tell the user why,
   * don't just make it disappear" instinct the swipe's own message already has). */
  onAddToActiveSetlist: (() => void) | null
  showAddButton: boolean
  /** True only in the touch lane - the reveal-on-drag "+ Zur aktiven Setlist" background and
   * the swipe-to-add fallback in LibraryView's handleDragEnd. */
  showSwipeReveal: boolean
  /** Pinned = always kept cached offline in "Selective" audio-sync mode (#49), independent
   * of whether the song is in the active setlist - toggled from the ⋯ menu (Marco, explicit
   * request to declutter the row), which trades away the previous always-visible pinned
   * indicator for a shorter row; the menu label itself still reflects current state
   * ("Offline anheften" vs. "Offline-Pin entfernen"). */
  pinned: boolean
  onTogglePin: () => void
  /** Prompts for a new title itself - same shape as SetlistDetail's own handleDuplicate. Only
   * reachable from the pointer-lane row menu (#178); touch's own ⋯ menu stays as it was. */
  onDuplicate: () => void
  /** Confirmation lives in the caller (matches every other delete flow in the app) - this is
   * called only once the user has already said yes. */
  onDelete: () => void
  /** Ring outline from LibraryView's own arrow-key list navigation (#178, pointer lane) -
   * separate from `selected` (bg-accent, "this is open in the right pane right now"), since
   * the keyboard-focused row and the currently-open one aren't always the same row. */
  keyboardFocused: boolean
}

function DraggableSongRow({
  song,
  onClick,
  selected,
  onAddToActiveSetlist,
  showAddButton,
  showSwipeReveal,
  pinned,
  onTogglePin,
  onDuplicate,
  onDelete,
  keyboardFocused,
  current = false,
  inActiveSetlist = false,
  note,
  onRemoveFromActiveSetlist,
}: DraggableSongRowProps) {
  const { t } = useTranslation('library')
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `song:${song.id}`,
    // Drag/swipe is a touch-only gesture now (Marco, explicit request) - the pointer/mouse
    // lane has the "+" button instead, so there's no drag left to disambiguate there at all,
    // not even the "drop directly onto an open setlist pane" case #191 still allowed.
    disabled: !showSwipeReveal,
  })
  // Right-click as an alternative to the "+" button/swipe gesture (#178, pointer lane only -
  // "not a replacement, both keep working") - controlled so the row itself can open it, not
  // just its own "⋯" trigger. showAddButton is exactly the pointer-lane signal already, no
  // need for a second prop that could drift out of sync with it.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuActions: OverflowMenuAction[] = showAddButton
    ? [
        {
          icon: 'listAdd',
          label: t('row.addActive'),
          onClick: () => onAddToActiveSetlist?.(),
          disabled: !onAddToActiveSetlist,
        },
        ...(inActiveSetlist && onRemoveFromActiveSetlist ? [{ icon: 'listRemove' as const, label: t('row.removeActive'), onClick: onRemoveFromActiveSetlist }] : []),
        { icon: 'duplicate', label: t('row.duplicate'), onClick: onDuplicate },
        { icon: pinned ? 'unpin' : 'pin', label: pinned ? t('row.unpin') : t('row.pin'), onClick: onTogglePin },
        { icon: 'delete', label: t('row.delete'), danger: true, onClick: onDelete },
      ]
    : [
        { icon: pinned ? 'unpin' : 'pin', label: pinned ? t('row.unpin') : t('row.pin'), onClick: onTogglePin },
        { icon: 'delete', label: t('row.delete'), danger: true, onClick: onDelete },
      ]

  return (
    <li className="relative overflow-hidden rounded-control">
      {/* Revealed by the row above sliding right - a solid row background at rest fully
          covers this, so no opacity/width math is needed to fake the Spotify swipe-reveal.
          Touch lane only - a mouse user dragging onto an open setlist pane isn't "swiping to
          the active setlist" at all, so this message would just be wrong for them.
          bg-control-strong, not bg-accent-2 (Marco: swiping a *selected* row was invisible -
          every theme's accent-2 is literally the same color as accent, so the row sliding away
          and the reveal underneath it were indistinguishable). control-strong is a neutral
          shade distinct from both bg-control (an unselected row) and bg-accent (a selected
          one), so the reveal stays visible either way. */}
      {showSwipeReveal && (
        <div className="absolute inset-0 flex items-center bg-control-strong px-4 text-base font-medium text-ink">
          {inActiveSetlist ? t('row.swipeRemove') : t('row.swipeAdd')}
        </div>
      )}
      {/* The listeners/ref live on this row surface itself, not just the title button inside it
          (Marco: after the first pass only the text was swipeable, not "the box" the way it used
          to be - here the whole visible row is the drag/swipe target, Spotify-style, same as
          before the "+"/⋯ split existed). A plain tap on the title, "+", or ⋯ still resolves as
          a click rather than a drag: the sensor's own 8px activationConstraint (see `sensors`
          below) only starts a drag once the pointer has actually moved, so it never swallows a
          same-spot tap on a nested button. "+"/⋯ read as unboxed accents within this row rather
          than boxes of their own (Marco, explicit request), the same way the ⠿ grip handle sits
          unboxed on SetlistDetail's own row. */}
      <div
        ref={setNodeRef}
        {...listeners}
        {...attributes}
        onContextMenu={(e) => {
          // Touch lane: leave the native long-press context menu alone entirely - this row
          // has no context menu to offer there, same actions already reachable via ⋯.
          if (!showAddButton) return
          e.preventDefault()
          setMenuOpen(true)
        }}
        style={{
          transform: CSS.Translate.toString(transform),
          transition: isDragging ? undefined : 'transform 200ms ease',
          // Without this, a touch device's browser claims the gesture as a native scroll
          // before dnd-kit's PointerSensor ever sees it - drags never start at all on a
          // real tablet/phone (confirmed live). pan-y (not none) keeps vertical list
          // scrolling working natively; only the horizontal swipe/drag is JS-driven.
          touchAction: 'pan-y',
        }}
        className={`relative z-content flex items-center gap-1 rounded-control py-1 pl-2 pr-1 ${
          selected ? 'bg-accent text-accent-ink' : 'bg-control [@media(hover:hover)]:hover:bg-control-hover'
        } ${keyboardFocused ? 'ring-2 ring-inset ring-accent' : ''} ${current ? 'outline outline-2 -outline-offset-2 outline-accent' : ''}`}
      >
        <button
          type="button"
          onClick={onClick}
          // Wraps instead of "…": title, artist and note are read in full on every size (#829).
          className="min-h-form min-w-0 flex-1 px-2 py-1 text-left text-base [overflow-wrap:anywhere]"
        >
          {song.title || t('untitled')}
          {song.artist && <span className={selected ? '' : 'text-ink-faint'}> — {song.artist}</span>}
          {note && <span className={selected ? '' : 'text-ink-faint'}> · {note}</span>}
        </button>
        {/* Setlist songs get a quiet icon, not the yellow outline - with most songs in the setlist
            the outlines drowned the titles; yellow stays for the current song alone. The icon comes after
            "Aktuell" so it stays in one column next to ⋯ (Marco, 2026-10-20). */}
        {current && <Badge tone={selected ? 'neutral' : 'accent'}>{t('row.current')}</Badge>}
        {inActiveSetlist && <Icon name="setlist" label={t('row.inActive')} className={selected ? '' : 'text-ink-faint'} />}
        {showAddButton && (
          <Button className="w-form flex-shrink-0" onClick={() => onAddToActiveSetlist?.()} disabled={!onAddToActiveSetlist} title={onAddToActiveSetlist ? t('row.addActive') : t('row.noActive')}>
            <Icon name="add" />
          </Button>
        )}
        <OverflowMenu
          title={song.title || t('untitled')}
          variant="flat"
          actions={menuActions}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        />
      </div>
    </li>
  )
}

/**
 * The "Bibliothek" (#20, refined for a Spotify-style mobile experience): search + a
 * horizontal Alle/Setlists/Songs filter, setlists newest-first then songs alphabetically,
 * and one drag gesture on every song row that lands differently depending on where it goes -
 * dropped onto an open setlist (desktop, both panes visible) adds it there; swiped right with
 * nowhere to drop (works on any screen size, including mobile) adds it to the *active*
 * setlist instead. Clicking a setlist shows its songs (via SetlistDetail, which still owns
 * all the actual setlist-management logic - reorder, variant pick, add/remove, duplicate,
 * activate); clicking any song shows a read-only SongPreview in the right pane first, same as
 * a setlist - a dedicated "Bearbeiten" button there is what actually opens SheetEditor
 * (Marco, explicit request: "as it is for the Setlists").
 */
export function LibraryView({ onGoToBoards }: { onGoToBoards?: () => void } = {}) {
  const { t } = useTranslation('library')
  const songs = useVisibleSongs()
  const saveSong = useSongsStore((state) => state.saveSong)
  const duplicateSong = useSongsStore((state) => state.duplicateSong)
  const removeSong = useSongsStore((state) => state.remove)
  const setlists = useVisibleSetlists()
  const saveSetlist = useSetlistsStore((state) => state.saveSetlist)
  // "Aktiv" (badge, outline) is the band's Gig setlist - what the master activates.
  const { activeSetlist, isMaster } = useQueue()
  // "Auftritt" never over a playing show, "Üben" never leaves one (useAppModeStore) - #1102.
  const gigPlaying = useShowStateStore((state) => state.state.playbackStatus === 'playing')
  const inGig = useAppModeStore((state) => state.mode === 'gig')
  const modeQueue = useShowModeCore().queue
  // The song loaded in the show right now (Gig: the shared queue, Solo: this device's own).
  const currentSongId = modeQueue.currentSong?.id ?? null
  // Swiping, the setlist icon on songs and the "Setlist" sort follow the setlist this device
  // plays: in Solo Üben the practised one, not the band's Gig setlist (#449, Marco 2026-11-03).
  const workingSetlist = modeQueue.activeSetlist
  const setlistSongIds = useMemo(() => new Set(workingSetlist?.entries.filter(isSongEntry).map((entry) => entry.songId) ?? []), [workingSetlist])
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const pinnedSongIds = useAudioPinsStore((state) => state.pinsFor(workspaceId))
  const togglePin = useAudioPinsStore((state) => state.togglePin)
  const promptText = useDialogStore((state) => state.promptText)
  const confirm = useDialogStore((state) => state.confirm)
  const alert = useDialogStore((state) => state.alert)
  // Gates the arrow-key list navigation below - Enter shouldn't also act on a focused list row
  // while e.g. a delete confirmation is open on top of it.
  const dialogOpen = useDialogStore((state) => state.request !== null)
  const inputCapability = useInputCapability()
  // Two-pane breakpoint (#178): moved down from a flat lg (1024px) to "desktop-wide, or
  // landscape at tablet width already" - a landscape tablet has the room for two panes well
  // below 1024px, same threshold SheetEditor.tsx's own 'panel' tier already uses.
  const isPanel = useIsPanelLayout()
  // The start page searches setlists and songs (#1101); "Alle Songs" has its own search.
  const [search, setSearch] = useState('')
  const [songSearch, setSongSearch] = useState('')
  const shows = useShows()
  const [sort, setSortState] = useState<LibrarySortChoice>(readSort)
  function setSort(next: LibrarySortChoice) {
    setSortState(next)
    try {
      localStorage.setItem(SORT_KEY, JSON.stringify(next))
    } catch {
      // Remembering is a convenience only.
    }
  }
  // "Geübt": this person's own Solo-Üben takes in the device's period; "Geprobt": the band's
  // Gig-mode plays in the band's period (Marco, 2026-10-07).
  const practiceLog = usePracticeLogStore((state) => state.entries)
  const practiceDays = useLibraryPrefsStore((state) => state.practiceDays)
  const showLogEvents = useShowLogStore((state) => state.events)
  const rehearsalWindow = useBandSettingsStore((state) => state.settings.rehearsalWindow) ?? DEFAULT_REHEARSAL_WINDOW
  const myProfileId = useActiveProfile()?.id ?? null
  const practice = useMemo(() => practiceStats(practiceLog, myProfileId, Date.now(), practiceDays), [practiceLog, myProfileId, practiceDays])
  const rehearsal = useMemo(
    () => rehearsalStats(showLogEvents, rehearsalWindow, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showLogEvents, JSON.stringify(rehearsalWindow)],
  )
  // Where the Bibliothek stands (#1100): empty = the lists, then each level opened from the one
  // before. Back always goes up exactly one level.
  const [path, setPathNow] = useState<Level[]>([])
  // Opening something else closes the open editor - asks first if it has unsaved changes.
  // Without unsaved changes it switches right away.
  const setPath = useCallback((next: Level[]): void => {
    if (!hasUnsavedChanges()) return setPathNow(next)
    void confirmLeave().then((ok) => ok && setPathNow(next))
  }, [])
  const top: Level | undefined = path[path.length - 1]
  const openSong = top?.type === 'song' ? songs.find((s) => s.id === top.songId) : undefined
  const parent: Level | undefined = path[path.length - 2]
  // What the lists mark as open: the outermost level.
  const opened: Level | undefined = path[0]
  const goUp = useCallback(() => setPath(path.slice(0, -1)), [path, setPath])
  // Back goes up one level (#341, #1100) - the song editor handles its own Back (unsaved changes).
  useBackHandler(top && top.type !== 'edit' ? goUp : null)
  const [swipeMessage, setSwipeMessage] = useState<string | null>(null)
  // Keyboard row navigation (#178, pointer lane only) - a separate "which row is arrow-keyed"
  // cursor from the opened `path` itself (see keyboardFocused's own doc comment on DraggableSongRow).
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))
  const { setNodeRef: setDropzoneRef, isOver } = useDroppable({
    id: SETLIST_DROPZONE_ID,
    disabled: top?.type !== 'setlist',
  })

  const term = search.trim().toLowerCase()
  const songMatches = (s: Song, q: string) => s.title.toLowerCase().includes(q) || !!s.artist?.toLowerCase().includes(q)
  const filteredSetlists = useMemo(() => {
    const matches = term ? setlists.filter((s) => s.name.toLowerCase().includes(term)) : setlists
    return sortSetlists(matches, sort.setlists.by, sort.setlists.reversed)
  }, [setlists, term, sort.setlists])
  // Songs found from the start page (#1101): a block of their own below the setlists, by title.
  const songHits = useMemo(() => (term ? songs.filter((s) => songMatches(s, term)).sort((a, b) => a.title.localeCompare(b.title)) : []), [songs, term])
  const songTerm = songSearch.trim().toLowerCase()
  // "Setlist" without an active setlist: the button stays (greyed out), the list sorts by title -
  // the stored choice comes back once a setlist is active again (Marco, #1157).
  const setlistSortIdle = sort.songs.by === 'setlist' && !workingSetlist
  const songSort = useMemo(() => (setlistSortIdle ? { by: 'title' as const, reversed: false } : sort.songs), [setlistSortIdle, sort.songs])
  const filteredSongs = useMemo(() => {
    const matches = songTerm ? songs.filter((s) => songMatches(s, songTerm)) : songs
    return sortSongs(matches, songSort.by, { activeSetlist: workingSetlist ?? null, practice, rehearsal }, songSort.reversed)
  }, [songs, songTerm, songSort, workingSetlist, practice, rehearsal])
  // Post-show reports live in their setlist (#1101); those that know none get a list of their own.
  const reportsBySetlist = useMemo(() => {
    const map = new Map<string, ShowGroup[]>()
    for (const show of shows) if (show.setlistId) map.set(show.setlistId, [...(map.get(show.setlistId) ?? []), show])
    return map
  }, [shows])
  const setlistIds = useMemo(() => new Set(setlists.map((s) => s.id)), [setlists])
  const orphanReports = useMemo(() => shows.filter((show) => !show.setlistId || !setlistIds.has(show.setlistId)), [shows, setlistIds])
  // Inside "Alle Songs" the keys move through the songs, elsewhere through the setlists.
  const inAllSongs = opened?.type === 'allSongs'

  // Flat, on-screen-order list of what ↑/↓ actually moves through - the rows on screen.
  const focusableItems = useMemo(
    () =>
      inAllSongs
        ? filteredSongs.map((s) => ({ type: 'song' as const, id: s.id }))
        : filteredSetlists.map((s) => ({ type: 'setlist' as const, id: s.id })),
    [inAllSongs, filteredSongs, filteredSetlists],
  )

  /** A setlist, show or song from the lists: the path starts over with it. Opening the open one
   * again closes it (Marco, explicit request). useCallback so the keyboard-nav effect below can list
   * it as a dependency without tearing its listener down on every render. */
  const openFromList = useCallback(
    (level: Level) => setPath(path.length === 1 && sameLevel(opened, level) ? [] : [level]),
    [path, opened, setPath],
  )

  /** A song from a setlist's running order (in the setlist, or beside an opened song): one level
   * below that setlist. The marked one again goes back up to the setlist. */
  const openFromSetlist = useCallback(
    (songId: string, variantId: string | null, entryId?: string) => {
      let depth = path.length - 1
      while (depth >= 0 && path[depth].type !== 'setlist') depth -= 1
      if (depth < 0) return
      const base = path.slice(0, depth + 1)
      const song: Level = { type: 'song', songId, variantId, entryId }
      setPath(sameLevel(path[depth + 1], song) ? base : [...base, song])
    },
    [path, setPath],
  )

  /** A song of the catalog: always below "Alle Songs" (#1101) - also when found from the start
   * page. The open one again goes back up to the list. */
  const openInAllSongs = useCallback(
    (songId: string) => {
      const song: Level = { type: 'song', songId, variantId: null }
      setPath(inAllSongs && sameLevel(path[1], song) ? [{ type: 'allSongs' }] : [{ type: 'allSongs' }, song])
    },
    [inAllSongs, path, setPath],
  )

  /** A post-show report: one level below the setlist (or the "ohne Setlist" list) it lies in. */
  function openReport(showId: string) {
    let depth = path.length - 1
    while (depth >= 0 && path[depth].type !== 'setlist' && path[depth].type !== 'reports') depth -= 1
    setPath([...path.slice(0, depth + 1), { type: 'show', id: showId }])
  }

  // Desktop keyboard shortcuts (#178): ↑/↓ move the focus cursor through focusableItems, Enter
  // opens whatever's currently focused, ⌘F/Ctrl+F jumps to the search box from anywhere on the
  // page. Pointer lane only, and never while a dialog is open on top (Enter confirming e.g. a
  // delete prompt shouldn't also act on a focused row underneath it).
  useEffect(() => {
    if (inputCapability !== 'pointer' || dialogOpen) return

    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }
      // Anywhere the user is actually typing (the search box itself, a rename field, etc.) -
      // arrow keys/Enter there mean "move the text cursor"/"submit this field", not "navigate
      // the list".
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setFocusedIndex((i) => (i === null ? 0 : Math.min(i + 1, focusableItems.length - 1)))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setFocusedIndex((i) => (i === null ? 0 : Math.max(i - 1, 0)))
      } else if (e.key === 'Enter' && focusedIndex !== null) {
        const item = focusableItems[focusedIndex]
        if (!item) return
        if (item.type === 'setlist') openFromList({ type: 'setlist', id: item.id })
        else openInAllSongs(item.id)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
    // openFromList reads the path (its open-again check) - leaving it out risked the classic
    // stale-closure bug: Enter acting on an old path.
  }, [inputCapability, dialogOpen, focusableItems, focusedIndex, openFromList, openInAllSongs])


  // #183: name + optional starting songs in one dialog (NewSetlistDialog).
  const [creatingSetlist, setCreatingSetlist] = useState(false)
  function createSetlist() {
    setCreatingSetlist(true)
  }
  function finishCreateSetlist(name: string, songIds: string[]) {
    setCreatingSetlist(false)
    const setlist: Setlist = {
      id: randomId(),
      name,
      entries: songIds.map((songId) => ({ id: randomId(), songId, variantId: null, trackId: null })),
      createdAt: Date.now(),
    }
    saveSetlist(setlist)
    setPath([{ type: 'setlist', id: setlist.id }])
  }
  const songsAlphabetical = useMemo(() => [...songs].sort((a, b) => a.title.localeCompare(b.title)), [songs])

  /** Song creation/deletion moved here from SheetEditor (Marco, explicit request) - the editor
   * is now purely for editing a song that already exists, same as SetlistDetail is purely for
   * editing a setlist that already exists. A brand-new song starts with a title and nothing
   * else; its default variant is created lazily the moment SheetEditor opens it
   * (`ensureDefaultVariant`, same lazy-migration path a pre-variant legacy song already uses). */
  // #182: a guided flow (NewSongWizard) instead of a bare title prompt - nothing is written until
  // its last step.
  const [creatingSong, setCreatingSong] = useState(false)
  function createSong() {
    setCreatingSong(true)
  }
  async function finishCreateSong(song: Song, variant: SongVariant) {
    setCreatingSong(false)
    await saveSong(song)
    await putVariant(variant)
    // Straight to the editor, not the preview - Back from there lands on the new song's preview.
    setPath([
      { type: 'allSongs' },
      { type: 'song', songId: song.id, variantId: null },
      { type: 'edit', songId: song.id, variantId: null, fresh: true },
    ])
  }

  /** "Üben" / "Auftritt" (#1102): this device goes there, then the Boards show it. */
  function practiceAction(setlistId: string | null, entryId: string | null, catalogOrder: string[] | null = null): PageAction {
    return {
      icon: 'repeat',
      label: t('go.practice'),
      variant: 'primary',
      disabled: inGig && gigPlaying,
      onClick: () => {
        if (practiceFrom(setlistId, entryId, catalogOrder)) onGoToBoards?.()
      },
    }
  }
  function showAction(setlistId: string, entryId: string | null): PageAction {
    return {
      icon: 'play',
      label: entryId ? t('go.showFromHere') : t('go.show'),
      disabled: !isMaster || gigPlaying,
      onClick: () => void showFrom(setlistId, entryId).then((ok) => ok && onGoToBoards?.()),
    }
  }
  /** A song's way to practice and play, by where it was opened from (#1102): in a setlist, that
   * setlist from this song; in Alle Songs, the whole catalog in the list's order, on this song. */
  function songGo(songId: string, entryId: string | undefined): PageAction[] {
    const from = path[path.length - 2]
    if (from?.type === 'setlist' && entryId) return [practiceAction(from.id, entryId), showAction(from.id, entryId)]
    const order = sortSongs(songs, songSort.by, { activeSetlist: workingSetlist ?? null, practice, rehearsal }, songSort.reversed).map((s) => s.id)
    return [practiceAction(null, songId, order)]
  }
  function songMenu(song: Song): MenuAction[] {
    const pinned = pinnedSongIds.includes(song.id)
    return [
      { icon: pinned ? 'unpin' : 'pin', label: pinned ? t('row.unpin') : t('row.pin'), onClick: () => togglePin(workspaceId, song.id) },
      { icon: 'duplicate', label: t('row.duplicate'), onClick: () => void handleDuplicateSong(song) },
      { icon: 'delete', label: t('row.delete'), danger: true, onClick: () => void handleDeleteSong(song) },
    ]
  }

  async function handleDeleteSong(song: Song) {
    const confirmed = await confirm(t('deleteSong', { title: song.title || t('untitled') }), {
      confirmLabel: t('delete'),
      danger: true,
    })
    if (!confirmed) return
    await removeSong(song.id)
    const at = path.findIndex((level) => (level.type === 'song' || level.type === 'edit') && level.songId === song.id)
    if (at >= 0) setPathNow(path.slice(0, at))
  }

  /** Reachable from a song row's pointer-lane context menu (#178) - same prompt shape as
   * SetlistDetail's own handleDuplicate. Stays put on the source song rather than jumping to
   * the copy, same as duplicating a setlist doesn't navigate away from the original either. */
  async function handleDuplicateSong(song: Song) {
    const name = await promptText(t('duplicateSong'), {
      label: t('copyTitle'),
      defaultValue: t('copyName', { name: song.title }),
    })
    if (!name?.trim()) return
    await duplicateSong(song.id, name.trim())
  }

  /** Into the editor's draft if that setlist is being edited (it would be overwritten by the next
   * "Speichern" otherwise), else straight into the stored setlist. True = went into the draft. */
  function changeSetlist(target: Setlist, change: (setlist: Setlist) => Setlist): boolean {
    if (changeSetlistDraft(target.id, change)) return true
    saveSetlist(change(target))
    return false
  }

  function addSongToSetlist(setlistId: string, songId: string): boolean {
    const target = setlists.find((s) => s.id === setlistId)
    if (!target) return false
    return changeSetlist(target, (setlist) => ({ ...setlist, entries: [...setlist.entries, songEntry(songId)] }))
  }

  function showTransientMessage(text: string) {
    setSwipeMessage(text)
    setTimeout(() => setSwipeMessage(null), 2000)
  }

  /** Shared by the swipe gesture and the "+" button (Marco: dragging is natural on touch,
   * awkward with a mouse) - both land on the setlist this device plays (Gig: the active one, Solo Üben: the practised one). */
  function addToActiveSetlist(songId: string) {
    if (!workingSetlist) {
      showTransientMessage(t('row.noActive'))
      return
    }
    const intoDraft = addSongToSetlist(workingSetlist.id, songId)
    showTransientMessage(t('added', { name: workingSetlist.name }) + (intoDraft ? t('notSaved') : ''))
  }

  /** The way back (Marco, 2026-10-07): swiping a song that is already in the active setlist takes
   * it out again - its last entry there. Never the entry that is loaded right now: that would
   * move the show on under the band's feet (or this device's own practice). */
  function removeFromActiveSetlist(songId: string) {
    if (!workingSetlist) return
    const loadedEntryId = modeQueue.currentEntry?.id ?? null
    const lastRemovable = (setlist: Setlist) => [...setlist.entries].reverse().find((e) => isSongEntry(e) && e.songId === songId && e.id !== loadedEntryId)
    if (!lastRemovable(workingSetlist)) {
      showTransientMessage(t('loadedNow'))
      return
    }
    const intoDraft = changeSetlist(workingSetlist, (setlist) => {
      const entry = lastRemovable(setlist)
      return entry ? { ...setlist, entries: setlist.entries.filter((e) => e.id !== entry.id) } : setlist
    })
    showTransientMessage(t('removed', { name: workingSetlist.name }) + (intoDraft ? t('notSaved') : ''))
  }

  function handleDragEnd(event: DragEndEvent) {
    const songId = typeof event.active.id === 'string' ? event.active.id.replace('song:', '') : ''
    if (!songId) return

    if (event.over?.id === SETLIST_DROPZONE_ID && top?.type === 'setlist') {
      addSongToSetlist(top.id, songId)
      return
    }

    // This whole handler only runs for a row that could actually start a drag - the
    // pointer/mouse lane disables dragging at the source (DraggableSongRow's own `disabled`
    // on useDraggable), not here, so there's exactly one place deciding whether dragging is
    // even possible rather than two checks that could drift apart.
    if (event.delta.x >= SWIPE_THRESHOLD_PX) {
      if (setlistSongIds.has(songId)) removeFromActiveSetlist(songId)
      else addToActiveSetlist(songId)
    }
  }

  /** What a level is called in the path. */
  function labelOf(level: Level): string {
    switch (level.type) {
      case 'setlist':
        return setlists.find((s) => s.id === level.id)?.name ?? t('title')
      case 'song':
      case 'edit':
        return songs.find((s) => s.id === level.songId)?.title || t('untitled')
      case 'show':
        return t('reportTitle')
      case 'allSongs':
        return t('allSongs')
      case 'reports':
        return t('reportsWithout')
    }
  }
  /** The path above the level at `depth`: the Bibliothek itself, then each level before it. */
  function trailTo(depth: number): Crumb[] {
    return [
      { label: t('title'), onClick: () => setPath([]) },
      ...path.slice(0, depth).map((level, index) => ({ label: labelOf(level), onClick: () => setPath(path.slice(0, index + 1)) })),
    ]
  }

  // SheetEditor owns its own full-height (`h-full`) two-column layout - it can't nest inside
  // this view's right pane without a double-height conflict, so the editor replaces the whole
  // tree. Its ← goes up one level, to the song's preview (#1100).
  if (top?.type === 'edit') {
    return (
      <SheetEditor
        songId={top.songId}
        variantId={top.variantId}
        // A song just created opens on its facts (#1103).
        startView={top.fresh ? 'song' : 'text'}
        // The editor already asked about unsaved changes before calling this.
        onBack={() => setPathNow(path.slice(0, -1))}
      />
    )
  }

  // Wide: the left shows the list the open thing lies in (#1100) - a setlist's running order, "Alle
  // Songs", or the reports without a setlist; otherwise the start page.
  const leftSetlist = isPanel && top?.type === 'song' && parent?.type === 'setlist' ? setlists.find((s) => s.id === parent.id) ?? null : null
  const leftAllSongs = isPanel && top?.type === 'song' && parent?.type === 'allSongs'
  const leftReports = isPanel && top?.type === 'show' && parent?.type === 'reports'
  // ← where the level above is not on screen: always on the phone; wide, from the second level on
  // (the first one's list stays beside it).
  const back = isPanel && path.length === 1 ? undefined : goUp
  const pickedId = (type: 'setlist' | 'show') => (opened?.type === type ? opened.id : null)
  const withContent = (list: ShowGroup[]) => countShowsWithContent(list)

  /** The whole catalog (#1101): its own search and sorting, swipe to the setlist this device plays. */
  const songsBlock = (selectedSongId: string | null) => (
    <>
      <input
        ref={inAllSongs ? searchInputRef : undefined}
        type="text"
        value={songSearch}
        onChange={(e) => setSongSearch(e.target.value)}
        placeholder={t('searchSongs')}
        aria-label={t('searchSongs')}
        className={`h-form flex-shrink-0 px-4 text-base ${INPUT}`}
      />
      <Segmented
        label={t('sortSongs')}
        value={songSort.by}
        onChange={(by) => (by === 'setlist' && !workingSetlist ? void alert(t('sortSetlistNone')) : setSort({ ...sort, songs: { by, reversed: false } }))}
        // Tapping the chosen order again reverses it (Marco, 2026-10-07).
        onSelectedTap={() => setSort({ ...sort, songs: { by: songSort.by, reversed: !songSort.reversed } })}
        options={(Object.keys(SONG_SORT_LABEL) as SongSort[]).map((value) => ({
          value,
          label: sortLabel(SONG_SORT_LABEL[value], value === songSort.by, songSort.reversed),
          unavailable: value === 'setlist' && !workingSetlist,
        }))}
      />
      {/* What "Geübt" / "Geprobt" count, right where they sort (2026-10-16). */}
      {sort.songs.by === 'practiced' && <PracticeWindowSettings />}
      {sort.songs.by === 'rehearsed' && <RehearsalWindowSettings />}
      <ul className="flex flex-col gap-1">
        {filteredSongs.map((song, idx) => (
          <DraggableSongRow
            key={song.id}
            song={song}
            onClick={() => openInAllSongs(song.id)}
            selected={selectedSongId === song.id}
            current={song.id === currentSongId}
            inActiveSetlist={!!workingSetlist && setlistSongIds.has(song.id)}
            note={
              sort.songs.by === 'practiced'
                ? playNote(practice.get(song.id), t('window.days', { count: practiceDays }), 'practiced')
                : sort.songs.by === 'rehearsed'
                  ? playNote(rehearsal.get(song.id), windowText(rehearsalWindow), 'rehearsed')
                  : undefined
            }
            onRemoveFromActiveSetlist={() => removeFromActiveSetlist(song.id)}
            onAddToActiveSetlist={workingSetlist ? () => addToActiveSetlist(song.id) : null}
            showAddButton={inputCapability === 'pointer'}
            showSwipeReveal={inputCapability === 'touch'}
            pinned={pinnedSongIds.includes(song.id)}
            onTogglePin={() => togglePin(workspaceId, song.id)}
            onDuplicate={() => void handleDuplicateSong(song)}
            onDelete={() => void handleDeleteSong(song)}
            keyboardFocused={inAllSongs && focusedIndex === idx}
          />
        ))}
      </ul>
      <AddRow label={t('newSong')} onClick={() => void createSong()} />
    </>
  )

  /** The start page (#1101): "Alle Songs" first, then the setlists; the search finds songs too. */
  const startList = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <input
        ref={inAllSongs ? undefined : searchInputRef}
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={t('searchAll')}
        aria-label={t('search')}
        className={`h-form flex-shrink-0 px-4 text-base ${INPUT}`}
      />
      <button
        type="button"
        onClick={() => openFromList({ type: 'allSongs' })}
        className={`flex h-14 w-full flex-shrink-0 items-center gap-3 rounded-control px-4 text-left text-base font-semibold ${
          inAllSongs ? 'bg-accent text-accent-ink' : 'bg-control-strong [@media(hover:hover)]:hover:bg-control-hover'
        }`}
      >
        <Icon name="library" />
        <span className="min-w-0 flex-1 truncate">{t('allSongs')}</span>
        <span className={`font-normal ${inAllSongs ? '' : 'text-ink-faint'}`}>{songs.length}</span>
      </button>
      <Segmented
        label={t('sortSetlists')}
        value={sort.setlists.by}
        onChange={(by) => setSort({ ...sort, setlists: { by, reversed: false } })}
        onSelectedTap={() => setSort({ ...sort, setlists: { ...sort.setlists, reversed: !sort.setlists.reversed } })}
        options={(Object.keys(SETLIST_SORT_LABEL) as SetlistSort[]).map((value) => ({
          value,
          label: sortLabel(SETLIST_SORT_LABEL[value], value === sort.setlists.by, sort.setlists.reversed),
        }))}
      />
      <ul className="flex flex-col gap-1">
        {filteredSetlists.map((setlist, idx) => (
          <li key={setlist.id}>
            <button
              type="button"
              onClick={() => openFromList({ type: 'setlist', id: setlist.id })}
              className={`h-14 w-full rounded-control px-4 text-left text-base ${
                pickedId('setlist') === setlist.id
                  ? 'bg-accent text-accent-ink'
                  : 'bg-control [@media(hover:hover)]:hover:bg-control-hover'
              } ${!inAllSongs && focusedIndex === idx ? 'ring-2 ring-inset ring-accent' : ''} ${
                // Active = yellow outline + badge, like the active band (docs/15 D4).
                activeSetlist?.id === setlist.id ? 'outline outline-2 -outline-offset-2 outline-accent' : ''
              }`}
            >
              {setlist.name}{' '}
              <span
                className={
                  pickedId('setlist') === setlist.id
                    ? ''
                    : 'text-ink-faint'
                }
              >
                ({setlist.entries.filter(isSongEntry).length})
              </span>
              {/* The gig date like a song's artist (Marco, 2026-10-07). */}
              {setlist.performanceDate && (
                <span className={pickedId('setlist') === setlist.id ? '' : 'text-ink-faint'}> — {formatGigDate(setlist.performanceDate)}</span>
              )}
              {/* "Aktiv" = a badge (docs/15 D4), never the yellow fill a selection has. */}
              {activeSetlist?.id === setlist.id && (
                <span className="ml-2">
                  <Badge tone={pickedId('setlist') === setlist.id ? 'neutral' : 'accent'}>{t('active')}</Badge>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {/* Adding sits below the last entry, like every list (docs/15 AddRow). */}
      {!term && <AddRow label={t('newSetlist')} onClick={createSetlist} />}
      {term && songHits.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="px-1 pt-2 text-sm font-semibold uppercase tracking-widest text-ink-muted">{t('songHits')}</h3>
          <ul className="flex flex-col gap-1">
            {songHits.map((song) => (
              <li key={song.id}>
                <button
                  type="button"
                  onClick={() => openInAllSongs(song.id)}
                  className="min-h-form w-full truncate rounded-control bg-control px-4 py-3 text-left text-base [@media(hover:hover)]:hover:bg-control-hover"
                >
                  {song.title || t('untitled')}
                  {song.artist && <span className="text-ink-faint"> — {song.artist}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {term && songHits.length === 0 && filteredSetlists.length === 0 && <p className="text-ink-faint">{t('noHits')}</p>}
      {/* Older reports that know no setlist (from before #1101, Rig-Checks): one quiet entry. */}
      {!term && withContent(orphanReports) > 0 && (
        <button
          type="button"
          onClick={() => openFromList({ type: 'reports' })}
          className={`min-h-form w-full rounded-control px-4 text-left text-base ${
            opened?.type === 'reports' ? 'bg-accent text-accent-ink' : 'text-ink-muted [@media(hover:hover)]:hover:bg-control-hover'
          }`}
        >
          {t('reportsWithout')} ({withContent(orphanReports)})
        </button>
      )}
    </div>
  )

  const reportsPage = (
    <div className="flex flex-col gap-3">
      <PageHeader back={back && { label: i18n.t('common:actions.back'), onClick: back }} trail={trailTo(path.length - 1)} title={t('reportsWithout')} />
      <ShowList shows={orphanReports} selectedId={null} onOpen={openReport} />
    </div>
  )

  const leftColumn = leftSetlist ? (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <h2 className="break-words text-xl font-bold text-ink">{leftSetlist.name}</h2>
      <SetlistEntryList compact setlist={leftSetlist} onSelectSong={openFromSetlist} selectedEntryId={top?.type === 'song' ? top.entryId ?? null : null} />
    </div>
  ) : leftAllSongs ? (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <h2 className="break-words text-xl font-bold text-ink">{t('allSongs')}</h2>
      {songsBlock(top?.type === 'song' ? top.songId : null)}
    </div>
  ) : leftReports ? (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <h2 className="break-words text-xl font-bold text-ink">{t('reportsWithout')}</h2>
      <ShowList shows={orphanReports} selectedId={top?.type === 'show' ? top.id : null} onOpen={openReport} />
    </div>
  ) : (
    startList
  )

  return (
    // pointerWithin, not dnd-kit's default rectIntersection: this drags a small song row
    // onto a whole large pane, and rectIntersection compares the *dragged item's* rect
    // against the droppable - confirmed live that it never registers a hit here even with
    // full geometric overlap. pointerWithin checks the pointer's own coordinates instead,
    // which is what "drop it anywhere in this pane" actually means.
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      modifiers={[restrictToHorizontalAxis, clampSwipe]}
      onDragEnd={handleDragEnd}
    >
      {/* Like System (Marco, 2026-10-07): no cards on the black background. Wide: the list column
          on the left (surface, divider), what is open on the right (#1100). Narrow: one column -
          the start page, or what is open with ← and the path (#178). */}
      <div className={`flex h-full sb-app-bg text-ink ${isPanel ? '' : 'flex-col'}`}>
        <div
          className={`min-h-0 flex-col ${isPanel ? 'flex w-[min(26rem,40%)] flex-shrink-0 border-r border-line bg-surface' : top ? 'hidden' : 'flex flex-1'}`}
        >
          {leftColumn}
        </div>

        <div
          ref={setDropzoneRef}
          className={`min-h-0 flex-1 flex-col overflow-y-auto p-4 ${isPanel || top ? 'flex' : 'hidden'} ${
            // Dropping a song onto the open setlist: the whole detail area lights up.
            isOver ? 'outline outline-2 -outline-offset-4 outline-accent' : ''
          }`}
        >
          {top?.type === 'setlist' ? (
            <SetlistDetail
              key={top.id}
              setlistId={top.id}
              onSelectSong={openFromSetlist}
              onDeleted={() => setPathNow(path.slice(0, -1))}
              onBack={back}
              trail={trailTo(path.length - 1)}
              reports={reportsBySetlist.get(top.id) ?? []}
              onOpenReport={openReport}
              go={[practiceAction(top.id, null), showAction(top.id, null)]}
            />
          ) : top?.type === 'show' ? (
            <ShowDetail key={top.id} showId={top.id} onBack={back} trail={trailTo(path.length - 1)} />
          ) : top?.type === 'song' ? (
            <SongPreview
              onBack={back}
              trail={trailTo(path.length - 1)}
              songId={top.songId}
              variantId={top.variantId}
              // The variant picked in the preview is the one the editor opens - and the one the
              // preview shows again on the way back.
              onEdit={(variantId) => setPath([...path.slice(0, -1), { ...top, variantId }, { type: 'edit', songId: top.songId, variantId }])}
              go={songGo(top.songId, top.entryId)}
              menu={openSong ? songMenu(openSong) : []}
            />
          ) : top?.type === 'allSongs' ? (
            <div className="flex flex-col gap-3">
              <PageHeader
                back={back && { label: i18n.t('common:actions.back'), onClick: back }}
                trail={trailTo(path.length - 1)}
                title={t('allSongs')}
                subtitle={t('songCount', { count: songs.length })}
              />
              {songsBlock(null)}
            </div>
          ) : top?.type === 'reports' ? (
            reportsPage
          ) : (
            <div className="flex h-full items-center justify-center text-ink-faint">{t('pickItem')}</div>
          )}
        </div>
      </div>

      {creatingSetlist && (
        <NewSetlistDialog songs={songsAlphabetical} onCancel={() => setCreatingSetlist(false)} onDone={finishCreateSetlist} />
      )}

      {/* Fixed overlay, not part of either pane's own flow (Marco, explicit request) - it used
          to sit inline above the Setlists/Songs sections, so it shifted that whole list down
          every time it appeared/disappeared. Floats centered near the bottom of the screen
          instead, like a toast, and never intercepts touches/clicks meant for whatever's
          underneath it. */}
      {swipeMessage && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-dialog flex justify-center px-4">
          <p className="rounded-sb-pill bg-control-strong px-4 py-2 text-center text-sm text-ink shadow-sb">
            {swipeMessage}
          </p>
        </div>
      )}
      {creatingSong && <NewSongWizard onCancel={() => setCreatingSong(false)} onFinish={(song, variant) => void finishCreateSong(song, variant)} />}
    </DndContext>
  )
}
