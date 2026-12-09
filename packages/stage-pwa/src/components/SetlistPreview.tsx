import i18n from '../i18n'
import { DEFAULT_TRANSITION_DELAY_MS, isSongEntry, isTransitionEntry, type Setlist } from 'shared-types'
import { useSongsStore } from '../store/useSongsStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { formatItemSeconds } from '../lib/formatItemDuration'
import { resolveVariantForEntry } from '../lib/computeQueue'
import { VARIANT_ISSUE_LABEL } from '../lib/variantLabel'
import { type OverflowMenuAction } from './OverflowMenu'
import { Badge, PageHeader, type Crumb, type PageAction } from './ui'
import { SetlistTransitionChip, SetlistTransitionSeam } from './SetlistTransition'
import { ShowList, type ShowGroup } from './PostShowReport'
import { useTranslation } from 'react-i18next'

interface SetlistPreviewProps {
  setlist: Setlist
  active: boolean
  /** Only the master may (de)activate - same rule as before. */
  canActivate: boolean
  onActivate: () => void
  onDeactivate: () => void
  onEdit: () => void
  menu: OverflowMenuAction[]
  onSelectSong: (songId: string, variantId: string | null, entryId?: string) => void
  /** Back to the list - on narrow screens only, as ← at the start of the title row (no row of its own). */
  onBack?: () => void
  /** Where this setlist lies in the Bibliothek (#1100). */
  trail?: Crumb[]
  /** Its post-show reports (#1101), newest first - with `onOpenReport` a "Gespielt" section. */
  reports?: ShowGroup[]
  onOpenReport?: (showId: string) => void
  /** "Üben" and "Auftritt" (#1102), before "Bearbeiten" - they come from the Bibliothek, which
   * knows the path. With them, "Bearbeiten" is no longer the main action. */
  go?: PageAction[]
}

/** "Do., 24.12.2026" from "2026-12-24". */
function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString(i18n.language, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
}

/**
 * A setlist at a glance, read-only - like SongPreview for a song (Marco, 2026-10-07): name, gig
 * date, schedule and the running order. Changing anything goes through "Bearbeiten"; only
 * (de)activating stays here, since that's what a show reaches for.
 */
export function SetlistPreview({ setlist, active, canActivate, onActivate, onDeactivate, onEdit, menu, onSelectSong, onBack, trail, reports, onOpenReport, go = [] }: SetlistPreviewProps) {
  const { t } = useTranslation('library')
  const songCount = setlist.entries.filter(isSongEntry).length
  // One grey line under the title instead of a row of chips (Marco, 2026-10-29: save space).
  const facts = [
    setlist.performanceDate && t('pv.gig', { date: formatDate(setlist.performanceDate) }),
    t('pv.songs', { count: songCount }),
    setlist.targetEndTime && t('pv.end', { time: setlist.targetEndTime }),
    setlist.defaultTransitionMs !== undefined && t('pv.pause', { s: Math.round(setlist.defaultTransitionMs / 1000) }),
    setlist.defaultSongDurationMs !== undefined && t('pv.songLength', { s: Math.round(setlist.defaultSongDurationMs / 1000) }),
  ].filter((fact): fact is string => !!fact)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto">
      <PageHeader
        back={onBack && { label: i18n.t('common:actions.back'), onClick: onBack }}
        trail={trail}
        actions={[...go, { icon: 'edit', label: t('edit'), variant: go.length > 0 ? 'secondary' : 'primary', onClick: onEdit }]}
        // (De)activating is not needed that often - in ⋮, first (Marco, 2026-10-30).
        menu={{
          title: setlist.name,
          actions: [
            active
              ? { icon: 'deactivate', label: t('pv.deactivate'), onClick: onDeactivate, disabled: !canActivate }
              : { icon: 'activate', label: t('pv.activate'), onClick: onActivate, disabled: !canActivate },
            ...menu,
          ],
        }}
        title={setlist.name}
        titleExtra={active && <Badge tone="accent">{t('active')}</Badge>}
        subtitle={facts.join(' · ')}
      />

      <SetlistEntryList setlist={setlist} onSelectSong={onSelectSong} />

      {/* What the band played from it (#1101) - the reports live with their setlist. */}
      {reports && onOpenReport && (
        <section className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
          <h3 className="text-xl font-bold text-ink">{t('pv.played')}</h3>
          {reports.length > 0 ? <ShowList shows={reports} selectedId={null} onOpen={onOpenReport} /> : <p className="text-ink-faint">{t('pv.notPlayed')}</p>}
        </section>
      )}
    </div>
  )
}

/**
 * The running order of a setlist - in its preview, and beside an opened song in the wide Bibliothek
 * (#1100), where the open song is marked like a picked row (docs/15 D7).
 */
export function SetlistEntryList({
  setlist,
  onSelectSong,
  selectedEntryId = null,
  compact = false,
}: {
  setlist: Setlist
  onSelectSong: (songId: string, variantId: string | null, entryId?: string) => void
  selectedEntryId?: string | null
  /** Beside an opened song: only the songs and items, no transition chips - quick to scan and tap. */
  compact?: boolean
}) {
  const { t } = useTranslation('library')
  const songs = useSongsStore((state) => state.songs)
  const variants = useSongVariantsStore((state) => state.variants)
  let songNumber = 0
  return setlist.entries.length === 0 ? (
    <p className="text-ink-faint">{t('pv.empty')}</p>
  ) : (
    // gap-4 leaves room for the transition chip on the seam; it does not add a row (#873).
    // The cards' taller padding (py-5) keeps the text clear of the chip (Marco, 2026-11-17).
    <ol className={`flex flex-col ${compact ? 'gap-1' : 'gap-4'}`}>
      {setlist.entries.map((entry, index) => {
        // The last entry has nothing to transition into, so it gets no chip.
        const transition =
          !compact && index < setlist.entries.length - 1 ? (
            <SetlistTransitionChip
              type={entry.transitionType ?? 'manual'}
              delayMs={entry.transitionDelayMs ?? DEFAULT_TRANSITION_DELAY_MS}
              isItem={isTransitionEntry(entry)}
            />
          ) : null
        const seam = transition && <SetlistTransitionSeam>{transition}</SetlistTransitionSeam>
        if (isTransitionEntry(entry)) {
          const seconds = entry.estimatedDurationMs !== undefined ? formatItemSeconds(entry.estimatedDurationMs) : null
          return entry.style === 'heading' ? (
            <li key={entry.id} className="relative mt-2 px-1 text-sm font-semibold uppercase tracking-widest text-ink-muted">
              {entry.title}
              {seam}
            </li>
          ) : (
            <li key={entry.id} className="relative px-4 py-2 text-base italic text-ink-faint">
              {entry.title}
              {seconds && ` · ${seconds}`}
              {seam}
            </li>
          )
        }
        songNumber += 1
        const song = songs.find((s) => s.id === entry.songId)
        // Always the variant that will play (Marco, 2026-10-29): "Abadschen (Standard)" when the
        // entry follows the song's default, the missing one's label when it is gone.
        const { variant, issue } = resolveVariantForEntry(entry, variants)
        const variantText = issue
          ? VARIANT_ISSUE_LABEL[issue]
          : variant && (entry.variantId === null ? t('variant.isDefault', { name: variant.label }) : variant.label)
        const variantBadge = issue
          ? variantText
          : variant && (entry.variantId === null ? t('variant.isDefaultShort', { name: variant.label }) : variant.label)
        const selected = entry.id === selectedEntryId
        return (
          <li key={entry.id} className="relative">
            <button
              type="button"
              onClick={() => onSelectSong(entry.songId, entry.variantId, entry.id)}
              aria-current={selected ? 'true' : undefined}
              className={`flex min-h-form w-full items-center gap-2 rounded-control ${compact ? 'py-2' : 'py-5'} pl-2 pr-3 text-left text-base ${selected ? 'bg-accent text-accent-ink' : 'bg-control [@media(hover:hover)]:hover:bg-control-hover'}`}
            >
              <span className={`w-6 flex-shrink-0 text-right tabular-nums ${selected ? '' : 'text-ink-faint'}`}>{songNumber}</span>
              {/* The variant as a badge (Marco, 2026-10-29) that always stays readable. From 600 px on
                  the right edge of the one line, title and band cut off first; on the phone that left
                  "All the small things — …" - there the band and the badge get a line of their own. */}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">
                    {song ? song.title || t('untitled') : <span className="text-ink-faint">{t('pv.songMissing')}</span>}
                    {song?.artist && <span className={`max-[599px]:hidden ${selected ? '' : 'text-ink-faint'}`}> — {song.artist}</span>}
                  </span>
                  {variantBadge && (
                    <span className="max-w-[45%] flex-shrink-0 overflow-hidden whitespace-nowrap max-[599px]:hidden" title={variantText ?? undefined}>
                      <Badge tone={issue ? 'danger' : 'neutral'}>{variantBadge}</Badge>
                    </span>
                  )}
                </span>
                {(song?.artist || variantBadge) && (
                  <span className="flex min-w-0 items-center gap-2 min-[600px]:hidden">
                    <span className={`min-w-0 flex-1 truncate ${selected ? '' : 'text-ink-faint'}`}>{song?.artist}</span>
                    {variantBadge && (
                      <span className="max-w-[60%] flex-shrink-0 overflow-hidden whitespace-nowrap" title={variantText ?? undefined}>
                        <Badge tone={issue ? 'danger' : 'neutral'}>{variantBadge}</Badge>
                      </span>
                    )}
                  </span>
                )}
              </span>
            </button>
            {seam}
          </li>
        )
      })}
    </ol>
  )
}
