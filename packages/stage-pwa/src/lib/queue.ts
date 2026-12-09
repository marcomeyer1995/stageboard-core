import { useMemo } from 'react'
import { isSongEntry, isTransitionEntry, type ShowState } from 'shared-types'
import { cachedQueue, computeQueue, type Queue } from './computeQueue'
import { getHostTime } from './clockSync'
import { randomId } from './id'
import { clickTimeline } from './beatGrid'
import { barMsAt, countInLeadMs, LIVE_TEMPO_ADJUST_LIMIT_PERCENT } from './metronome'
import { ARMED_TRANSPORT, computeActiveMs, computePlayedMs, transportOf, pause as pauseTransport, play as playTransport, PLAY_LEAD_MS, type PlayOptions, type TransportState } from './playbackTransport'
import { freshStartMs } from './playLead'
import { finalizeSongPlay, LENGTH_MARGIN_MS, shouldStartNewShow, UNKNOWN_LENGTH_CAP_MS } from './showLogTracking'
import { songDurationMs, stoppedNearEnd } from './entryDuration'
import { plannedPauseAfterMs } from './festivalClock'
import { useSetlistsStore } from '../store/useSetlistsStore'
import { useShowLogStore } from '../store/useShowLogStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useSongsStore } from '../store/useSongsStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { recordShowEvent } from './showLogRecord'

/** Reactive queue for use in components: current/next song, honoring the active setlist's order. */
export function useQueue(): Queue & { isMaster: boolean } {
  const songs = useSongsStore((state) => state.songs)
  const setlists = useSetlistsStore((state) => state.setlists)
  // Only what the queue is made of - not the whole show state, which changes with every patch.
  const activeSetlistId = useShowStateStore((state) => state.state.activeSetlistId)
  const activeEntryId = useShowStateStore((state) => state.state.activeEntryId)
  const isMaster = useShowStateStore((state) => state.isMaster)
  const variants = useSongVariantsStore((state) => state.variants)

  const queue = cachedQueue('gig', songs, setlists, activeSetlistId, activeEntryId, variants)
  return useMemo(() => ({ ...queue, isMaster }), [queue, isMaster])
}

/** Non-reactive equivalent for imperative callers (e.g. the MIDI trigger handler). */
export function getQueueSnapshot(): Queue {
  return computeQueue(
    useSongsStore.getState().songs,
    useSetlistsStore.getState().setlists,
    useShowStateStore.getState().state,
    useSongVariantsStore.getState().variants,
  )
}

function currentTransport(state: ShowState): TransportState {
  return transportOf(state)
}

export function transportPatch(t: TransportState): Partial<ShowState> {
  // Any transport change ends "Beendet" (#27) - only stopSongAtTrackEnd sets it.
  return { playbackStatus: t.status, playbackStartedAt: t.startedAt, playbackAccumulatedMs: t.accumulatedMs, playbackJump: t.jump ?? null, playbackSkippedMs: t.skippedMs ?? 0, trackEnded: false }
}

/** Rearms the current entry: no time accumulated, no active-entry-started marker - what both
 * Stop (after logging, below) and Reset leave behind, so a later Play on the same entry starts
 * a genuinely new take rather than silently extending the old one. */
const REARM_PATCH: Partial<ShowState> = { ...transportPatch(ARMED_TRANSPORT), activeEntryStartedAt: null, playbackLoop: null }

/** Logs the currently active entry's play-through if its active (unpaused) duration crossed
 * the minimum threshold - shared by every transition that ends a play-through: advancing the
 * queue, or an explicit Stop (#13). A no-op if the current entry was never actually activated
 * (activeEntryStartedAt null - e.g. Stop pressed with nothing ever having played). */
function finalizeCurrentSong(state: ShowState, now: number): void {
  const { currentEntry, currentSong, currentVariant, orderedItems, activeSetlist } = getQueueSnapshot()
  // An announcement / pause / heading between songs (#673): how long it really took against its plan.
  if (currentEntry !== null && isTransitionEntry(currentEntry) && state.activeEntryStartedAt !== null) {
    const startedAt = Math.round(state.activeEntryStartedAt)
    recordShowEvent({
      type: 'item-played',
      showId: state.currentShowId,
      at: startedAt,
      endedAt: Math.max(startedAt, Math.round(now)),
      title: currentEntry.title,
      style: currentEntry.style === 'heading' ? 'heading' : 'announcement',
      activeMs: Math.max(0, Math.round(now - state.activeEntryStartedAt)),
      ...(currentEntry.estimatedDurationMs !== undefined ? { plannedMs: Math.round(currentEntry.estimatedDurationMs) } : {}),
    })
    return
  }
  if (currentEntry === null || currentSong === null || state.activeEntryStartedAt === null) return

  // The time really played, not where the song stood (#64): jumps and loops (#479) leap in song time.
  const positionMs = computeActiveMs(currentTransport(state), now)
  const activeMs = computePlayedMs(currentTransport(state), now)
  const showId = state.currentShowId ?? randomId()
  // Never more than the song's length (+ click extension + margin) - #404.
  const length = isSongEntry(currentEntry) ? songDurationMs(currentEntry, currentVariant, state.trackOverride)?.ms : undefined
  const maxActiveMs = (length ?? UNKNOWN_LENGTH_CAP_MS) + (state.clickExtendMs ?? 0) + LENGTH_MARGIN_MS
  // The "never stopped" cap (#404) stays on the song time - a long loop is not a song left running.
  const result = finalizeSongPlay({ songId: currentSong.id, songTitle: currentSong.title }, state.activeEntryStartedAt, activeMs, now, showId, maxActiveMs + (activeMs - positionMs))
  // The same play-through always gets the same id: in 'Pro Person' master mode (#85) every
  // device of the master finalizes it - with a random id each, the Nachbericht (and "Geprobt")
  // counted the song twice; with one id the copies are one document (#409 review).
  // What was planned, for the Nachbericht's comparison (#64): the song's length and the setlist's
  // pause after it.
  const index = orderedItems.findIndex((item) => item.entry.id === currentEntry.id)
  const pauseAfter = index >= 0 ? plannedPauseAfterMs(orderedItems, index, activeSetlist) : null
  const planned = {
    ...(length !== undefined ? { plannedMs: Math.round(length) } : {}),
    ...(pauseAfter !== null ? { plannedPauseAfterMs: Math.round(pauseAfter) } : {}),
  }
  if (result) void useShowLogStore.getState().append({ id: `song-played-${showId}-${state.activeEntryStartedAt}`, type: 'song-played', ...result, ...planned })
}

/** The current song as the Nachbericht names it (#673), and where in it the show stands. */
function songAt(state: ShowState, now: number): { songId: string | null; songTitle: string; positionMs: number } {
  const { currentEntry, currentSong } = getQueueSnapshot()
  const songTitle = currentSong?.title ?? (currentEntry && isTransitionEntry(currentEntry) ? currentEntry.title : '')
  return { songId: currentSong?.id ?? null, songTitle, positionMs: Math.round(computeActiveMs(currentTransport(state), now)) }
}

/** Starts a fresh `show` in ShowLog if enough idle time passed since the last activity,
 * otherwise just bumps `lastActivityAt` - shared by every transition that activates an entry
 * for the first time (advancing the queue, or the very first Play of a session). */
function showBookkeepingPatch(state: ShowState, now: number, setlistId = getQueueSnapshot().activeSetlist?.id): Partial<ShowState> {
  if (!shouldStartNewShow(state.lastActivityAt, now)) return { lastActivityAt: now }
  const showId = randomId()
  void useShowLogStore.getState().append({ id: randomId(), showId, type: 'show-started', at: Math.round(now), ...(setlistId ? { setlistId } : {}) })
  return { currentShowId: showId, lastActivityAt: now }
}

/** Finalizes the outgoing entry's play-through, then activates `entryId` fresh (rearmed
 * transport, new activeEntryStartedAt) - the shared body of advanceToNextSong/PreviousSong. */
async function activateEntry(entryId: string, setlistId?: string): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const now = getHostTime()
  finalizeCurrentSong(state, now)
  await applyPatch({
    // Another setlist goes in the same change, so no device ever sees it with the old position.
    ...(setlistId !== undefined && { activeSetlistId: setlistId, trackEnded: false }),
    activeEntryId: entryId,
    activeEntryStartedAt: now,
    trackOverride: null,
    liveTempoAdjustPercent: 0,
    clickTrackOverride: null,
    clickExtendMs: 0,
    playbackLoop: null,
    ...transportPatch(ARMED_TRANSPORT),
    ...showBookkeepingPatch(state, now, setlistId),
  })
}

/**
 * "Auftritt" from the Bibliothek (#1102): this setlist becomes the band's, standing on `entryId`
 * (`null` = its first entry), armed, not playing. Master only, and never while the show plays -
 * the caller disables the button then; here it is just refused. True when it happened.
 */
export async function startShowAt(setlistId: string, entryId: string | null): Promise<boolean> {
  const { isMaster, state } = useShowStateStore.getState()
  if (!isMaster || state.playbackStatus === 'playing') return false
  const setlist = useSetlistsStore.getState().setlists.find((s) => s.id === setlistId)
  const target = entryId ?? setlist?.entries[0]?.id ?? null
  if (!setlist || !target) return false
  await activateEntry(target, setlistId)
  return true
}

/** Advances to the next song in the queue - only the Master-Token holder may do this. */
export async function advanceToNextSong(): Promise<void> {
  const { nextEntry } = getQueueSnapshot()
  if (!nextEntry) return
  await activateEntry(nextEntry.id)
}

/** Goes back to the previous song in the queue - only the Master-Token holder may do this. */
export async function advanceToPreviousSong(): Promise<void> {
  const { previousEntry } = getQueueSnapshot()
  if (!previousEntry) return
  await activateEntry(previousEntry.id)
}

export { PLAY_LEAD_MS }

/** Starts or resumes playback of the current entry (ShowTransportWidget's Play, #13). Also
 * bootstraps activation bookkeeping for a song that was never explicitly advanced to - e.g.
 * the very first song of a session, before "Next Song" has ever been pressed.
 *
 * On a genuinely fresh start (not a resume from pause), seeds the transport's `accumulatedMs`
 * from `countInLeadMs` (#25 follow-up) instead of always 0 - when the current variant has a
 * count-in configured that doesn't fit inside its own lead-in silence, this is negative, so
 * `elapsedMs` (playbackTransport.ts's `computeActiveMs`) counts up from a genuinely negative
 * time through 0 exactly when the backing track's real position 0 should start
 * (useAudioOutputDriver.ts defers `playLocalTrack` until then). A *resume* from pause is
 * untouched - it carries forward whatever `accumulatedMs` pause froze, correctly negative too
 * if paused mid-count-in. */
export async function playSong(opts: PlayOptions = {}): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const { currentEntry, currentSong, currentVariant, currentArrangement } = getQueueSnapshot()
  // A transition item (#29) plays too - as a silent countdown, so it has a clock but no song.
  if (!currentEntry || (!currentSong && !isTransitionEntry(currentEntry))) return
  // Its variant is missing (deleted, or the song has no default): nothing to play - no other
  // arrangement in its place (Queue.currentArrangement). The status bar says why.
  if (currentSong && !currentArrangement) return
  // Server time, not this device's clock: every tablet - this one included - computes the
  // elapsed time as getHostTime() minus playbackStartedAt (usePlaybackElapsedMs.ts). Stamped
  // with Date.now(), a Master whose clock ran 2.1 s ahead of the Host froze every
  // tablet's song clock for 2.1 s after Play and kept it 2.1 s late (measured 2026-09-27 -
  // docs/12's "Uhr-Basis beim Transportstart" risk).
  const now = getHostTime()

  const isFreshStart = state.activeEntryStartedAt === null
  // A new take - after Weiter/Zurück as much as after Stop - gets the count-in and the
  // ahead-of-time lead; only a resume from Pause continues where it was. Keyed on
  // activeEntryStartedAt, a Play right after Weiter (which already stamps it) had neither: the
  // track came in 160-300 ms into the song on 26 of 30 starts (2026-10-10, #468).
  const isNewTake = state.playbackStatus === 'stopped'
  const seedCountIn = isNewTake && !opts.skipCountIn && currentSong !== null
  const activeSong = currentArrangement
  // Ahead-of-time start (docs/00 §4, #468): the first sound lies the band's Play lead in the future
  // (playLead.ts), so every device - this one included - learns about Play before it must sound and
  // can start track and click exactly on time. Started "now", the Web Audio track came in 165 ms into
  // the song. The lead goes before the count-in, not before song time 0: with a count-in longer
  // than the lead its first click was due the moment Play was pressed (2026-11-06).
  const seededTransport: TransportState =
    seedCountIn && activeSong
      ? {
          ...currentTransport(state),
          accumulatedMs: freshStartMs(
            countInLeadMs(
              clickTimeline({
                beatGrid: currentVariant?.beatGrid,
                bpm: activeSong.bpm,
                timeSignature: activeSong.timeSignature,
                countInBars: currentVariant?.countInEnabled ? currentVariant.countInBars : 0,
              }),
            ),
          ),
        }
      : currentTransport(state)

  const patch: Partial<ShowState> = transportPatch(playTransport(seededTransport, now))
  if (isFreshStart) {
    Object.assign(patch, { activeEntryId: currentEntry.id, activeEntryStartedAt: now }, showBookkeepingPatch(state, now))
  }
  const where = songAt(state, now)
  await applyPatch(patch)
  // After the patch: a first Play may just have started the show the event belongs to.
  recordShowEvent({ type: 'playback', action: 'play', at: Math.round(now), ...where, positionMs: Math.max(0, where.positionMs) })
}

/** Freezes the current entry's play timer, expecting a resume soon (stage banter, retuning) -
 * excluded from the eventual logged duration (#13). */
export async function pauseSong(): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const now = getHostTime()
  recordShowEvent({ type: 'playback', action: 'pause', at: Math.round(now), showId: state.currentShowId, ...songAt(state, now) })
  await applyPatch(transportPatch(pauseTransport(currentTransport(state), now)))
}

/** Ends the current entry's play-through now: logs it if it qualifies, then rearms - unlike
 * Pause, this is a deliberate "we're done with this song" boundary. */
export async function stopSong(): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const now = getHostTime()
  const { currentEntry, currentVariant } = getQueueSnapshot()
  const ended = stoppedNearEnd(currentEntry && isSongEntry(currentEntry) ? currentEntry : null, currentVariant, state.trackOverride, computeActiveMs(currentTransport(state), now))
  recordShowEvent({ type: 'playback', action: 'stop', at: Math.round(now), showId: state.currentShowId, ...songAt(state, now) })
  finalizeCurrentSong(state, now)
  await applyPatch({ ...REARM_PATCH, trackEnded: ended })
}

/** Stop because the track ran out by itself (useAutoStopDriver): like Stop, but leaves the entry
 * marked "Beendet" for every device (#27). */
export async function stopSongAtTrackEnd(): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const now = getHostTime()
  recordShowEvent({ type: 'playback', action: 'track-end', at: Math.round(now), showId: state.currentShowId, ...songAt(state, now) })
  finalizeCurrentSong(state, now)
  await applyPatch({ ...REARM_PATCH, trackEnded: true })
}

/** No host (#782): every device that is not the master ends the song by itself at its end, at the
 * same moment as the master (they share the clock) - locally, nothing written or sent; the master's
 * own stop reaches everyone once the host is back. */
export function endSongLocally(): void {
  useShowStateStore.getState().applyLocally({ ...REARM_PATCH, trackEnded: true })
}

/** Rearms the current entry without logging anything - an explicit "that didn't count"
 * override (a false start), usable even past the confirmation threshold, unlike Stop. */
export async function resetSong(): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const now = getHostTime()
  recordShowEvent({ type: 'playback', action: 'reset', at: Math.round(now), showId: state.currentShowId, ...songAt(state, now) })
  await applyPatch(REARM_PATCH)
}

/** Swaps which of the current entry's tracks the shared live feed plays - e.g. a missing
 * guitarist means tonight needs the "1 guitar" mix instead of the setlist's usual "no guitar"
 * one (TrackOverrideWidget). Master-gated like every other ShowState write: it changes what
 * the whole band's shared audio-playback plugin plays, not a personal preference. Cleared
 * automatically once the entry changes (activateEntry above), so it never silently carries
 * over onto a different song. */
export async function setTrackOverride(trackId: string | null): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const { songId, songTitle } = songAt(state, getHostTime())
  // The track's name; '' = back to the setlist's own track.
  const value = trackId ? (getQueueSnapshot().currentVariant?.tracks.find((track) => track.id === trackId)?.label ?? trackId) : ''
  recordShowEvent({ type: 'sound', what: 'track', showId: state.currentShowId, songId, songTitle, value })
  await applyPatch({ trackOverride: trackId })
}

/** Nudges the live tempo correction Visual Metronome/future Click Generator apply on top of
 * the current song's bpm (TempoNudgeWidget) - Master-gated and shared like `trackOverride`
 * above, since it's one band-wide click/metronome speed, not a personal preference. Never
 * touches the song's own stored bpm; cleared automatically on song change (activateEntry). */
export async function setLiveTempoAdjustPercent(percent: number): Promise<void> {
  const { isMaster, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const clamped = Math.max(-LIVE_TEMPO_ADJUST_LIMIT_PERCENT, Math.min(LIVE_TEMPO_ADJUST_LIMIT_PERCENT, percent))
  const { state } = useShowStateStore.getState()
  if (clamped !== state.liveTempoAdjustPercent) {
    const { songId, songTitle } = songAt(state, getHostTime())
    recordShowEvent({ type: 'sound', what: 'tempo', showId: state.currentShowId, songId, songTitle, value: String(clamped) })
  }
  await applyPatch({ liveTempoAdjustPercent: clamped })
}

/** Like `setLiveTempoAdjustPercent` but relative to the current value read fresh from the store
 * at call time (TempoNudgeWidget's +/- buttons) - rather than an absolute value the caller
 * computed from a value it read earlier, which can go stale if a second tap fires before the
 * store has picked up the first tap's write and silently drop the increment. */
export async function nudgeLiveTempoAdjustPercent(deltaPercent: number): Promise<void> {
  const { state } = useShowStateStore.getState()
  await setLiveTempoAdjustPercent(state.liveTempoAdjustPercent + deltaPercent)
}

/** Forces the Click Generator on/off for tonight's performance of the current song, regardless
 * of its own authored `clickTrackEnabled` default - `null` reverts to that default. Master-gated
 * and shared like `trackOverride`/`liveTempoAdjustPercent` above; cleared automatically on song
 * change (activateEntry), so a force-off for one difficult song never silently carries over. */
export async function setClickTrackOverride(override: 'on' | 'off' | null): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster) return
  const { songId, songTitle } = songAt(state, getHostTime())
  // 'on' / 'off', '' = the song's own setting again.
  recordShowEvent({ type: 'sound', what: 'click', showId: state.currentShowId, songId, songTitle, value: override ?? '' })
  await applyPatch({ clickTrackOverride: override })
}

/** Pushes the current entry's auto-stop point (#231, `useAutoStopDriver.ts`) forward by `bars`
 * bars - a real-time "the band is running long, don't cut it off yet" trigger (dashboard button,
 * footswitch, or MIDI, all via CustomTriggerWidget/clientTranslator.ts's `click-track`
 * translator). Uses `barMsAt` against the current elapsed position, not the song's flat bpm, so
 * the pushed-forward amount matches whatever tempo is actually playing right now. Stacks:
 * firing again before the previous extension is reached pushes the end further still. A no-op
 * with nothing currently active - firing this after a song has already stopped would otherwise
 * silently carry a stale extension into whatever plays next (activateEntry always resets it to 0
 * on a genuine song change, but a stopped-but-still-current entry isn't one). Master-gated and
 * cleared on song change, same for-tonight-only pattern as `setLiveTempoAdjustPercent` above. */
export async function extendClickTrack(bars: number): Promise<void> {
  const { isMaster, state, applyPatch } = useShowStateStore.getState()
  if (!isMaster || state.playbackStatus === 'stopped') return
  const { currentVariant, currentArrangement } = getQueueSnapshot()
  if (!currentArrangement) return
  const activeSong = currentArrangement
  const elapsedMs = computeActiveMs(currentTransport(state), getHostTime())
  const perBarMs = barMsAt(
    elapsedMs,
    clickTimeline({
      beatGrid: currentVariant?.beatGrid,
      bpm: activeSong.bpm,
      timeSignature: activeSong.timeSignature,
      countInBars: currentVariant?.countInEnabled ? currentVariant.countInBars : 0,
    }),
  )
  const { songId, songTitle } = songAt(state, getHostTime())
  recordShowEvent({ type: 'sound', what: 'click-extend', showId: state.currentShowId, songId, songTitle, value: String(bars) })
  await applyPatch({ clickExtendMs: state.clickExtendMs + bars * perBarMs })
}
