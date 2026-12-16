import type { PlaybackStatus } from 'shared-types'
import type { Queue } from './computeQueue'
import type { PlayOptions, TransportState } from './playbackTransport'
import {
  advanceToNextSong,
  advanceToPreviousSong,
  nudgeLiveTempoAdjustPercent,
  pauseSong,
  playSong,
  resetSong,
  setClickTrackOverride,
  setLiveTempoAdjustPercent,
  setTrackOverride,
  stopSong,
  stopSongAtTrackEnd,
  useQueue,
} from './queue'
import {
  practiceAdvanceNext,
  practiceAdvancePrevious,
  practicePauseSong,
  practicePlaySong,
  practiceResetSong,
  practiceSetClickTrackOverride,
  practiceSetTrackOverride,
  practiceSetVariantOverride,
  practiceStopSong,
  practiceStopSongAtTrackEnd,
  usePracticeQueue,
} from './practiceQueue'
import { gigElapsedMsNow, usePlaybackElapsedMs } from './usePlaybackElapsedMs'
import { practiceElapsedMsNow, usePracticeElapsedMs } from './usePracticeElapsedMs'
import { useAppModeStore, type SessionMode } from '../store/useAppModeStore'
import { DEFAULT_PRACTICE_STATE, practiceTransportOf, usePracticeStateStore } from '../store/usePracticeStateStore'
import { drivesAutomation, useShowStateStore } from '../store/useShowStateStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

export interface ShowModeApi {
  mode: SessionMode
  queue: Queue
  elapsedMs: number | null
  playbackStatus: PlaybackStatus
  trackOverride: string | null
  /** Live +/- tempo correction on top of the current song's bpm (#140) - Gig mode only, always
   * 0/no-op in Practice mode (that's #61's Speed Trainer's territory, a deliberate practice
   * choice rather than a live-drift correction). */
  liveTempoAdjustPercent: number
  setLiveTempoAdjustPercent: (percent: number) => void
  nudgeLiveTempoAdjustPercent: (deltaPercent: number) => void
  /** Force-on/force-off of the Click Generator for the current song, overriding its own
   * authored `clickTrackEnabled` default (#25) - `null` means "use that default". Gig mode's
   * is a Master-gated, shared ShowState field (one band-wide click); Practice mode's is a
   * local, ungated per-device choice (usePracticeStateStore) - training with a fixed rhythm is
   * exactly what solo practice is for, so unlike liveTempoAdjustPercent this isn't Gig-only. */
  clickTrackOverride: 'on' | 'off' | null
  setClickTrackOverride: (override: 'on' | 'off' | null) => void
  /** How far (ms) the current entry's auto-stop point (#231, `useAutoStopDriver.ts`) has been
   * pushed forward by the live bar-extend trigger - read-only here (fired via
   * CustomTriggerWidget/clientTranslator.ts's `click-track` translator, not a direct UI action
   * on any queue/transport widget), so ShowTransportWidget can show "running in extended time". */
  clickExtendMs: number
  /** Whether THIS device may act right now - the Master-Token in Gig mode (unchanged), always
   * true in Practice mode (fully local, nothing to contend over). */
  canControl: boolean
  /** Runs the automatic master steps (next/stop at the track end, measuring tracks) - one device
   * even in Pro-Person mode (drivesAutomation in useShowStateStore.ts); always true in Solo. */
  drivesAutomation: boolean
  play: (opts?: PlayOptions) => Promise<void>
  pause: () => Promise<void>
  stop: () => Promise<void>
  /** Stop because the track ran out by itself - marks the entry "Beendet" (#27). */
  stopAtTrackEnd: () => Promise<void>
  /** The current entry stopped because its track ran out ("Beendet", #27). */
  trackEnded: boolean
  reset: () => Promise<void>
  next: () => Promise<void>
  previous: () => Promise<void>
  setTrackOverride: (trackId: string | null) => void
  /** Practice mode's variant picker (`null` = the entry's own variant). Gig mode has none - the
   * variant there is the setlist's, a band-wide choice - so `setVariantOverride` is `null` in
   * Gig mode, which is also how TrackOverrideWidget decides whether to offer the picker. */
  variantOverride: string | null
  setVariantOverride: ((variantId: string | null) => void) | null
  /** The transport behind `elapsedMs`, with a queued section jump (#479) - the show's in Gig, this
   * device's own in Solo. */
  transport: TransportState
  /** The section repeating until released (#479), or null. */
  sectionLoop: { startMs: number; endMs: number; label?: string; pass?: number; countIn?: { fromMs: number; bars: number } } | null
}

/**
 * The current song and playback state of the mode this device is in, **without** the per-frame
 * elapsed time: useShowMode() re-renders its caller on every animation frame while playing, which
 * an always-mounted hook (App.tsx) must never do - it re-rendered the whole app 60 times a second
 * (#400 review). `elapsedNow()` reads the position when asked.
 */
export function useShowModeSong(): { mode: SessionMode; queue: Queue; playbackStatus: PlaybackStatus; elapsedNow: () => number | null } {
  const mode = useAppModeStore((state) => state.mode)
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const gigQueue = useQueue()
  const practiceQueue = usePracticeQueue()
  const gigPlaybackStatus = useShowStateStore((state) => state.state.playbackStatus)
  const practicePlaybackStatus = usePracticeStateStore((state) => (state.byWorkspace[workspaceId] ?? DEFAULT_PRACTICE_STATE).playbackStatus)
  if (mode === 'practice') return { mode, queue: practiceQueue, playbackStatus: practicePlaybackStatus, elapsedNow: () => practiceElapsedMsNow(workspaceId) }
  return { mode, queue: gigQueue, playbackStatus: gigPlaybackStatus, elapsedNow: gigElapsedMsNow }
}

/**
 * The single thing every queue/transport-facing widget (NextSongWidget, ShowTransportWidget,
 * TrackOverrideWidget, PrompterWidget) reads instead of useQueue()/useShowStateStore directly -
 * so none of them need their own Gig-vs-Practice branching. Both underlying hooks are always
 * called (rules of hooks), and the inactive one's result is simply discarded; that's cheap
 * compared to the alternative of every widget re-implementing this same branch.
 *
 * Re-renders its caller on every animation frame while playing (`elapsedMs`). A component that
 * shows the clock only coarsely uses useShowModeCore() plus useFrameValue (#457).
 */
export function useShowMode(): ShowModeApi {
  const core = useShowModeCore()
  const gigElapsedMs = usePlaybackElapsedMs()
  const practiceElapsedMs = usePracticeElapsedMs()
  return { ...core, elapsedMs: core.mode === 'practice' ? practiceElapsedMs : gigElapsedMs }
}

/**
 * useShowMode() for code that needs the clock only when something happens - a pedal press, a MIDI
 * button, a planned action: `elapsedMs` is read at the moment it is read, so the caller doesn't
 * re-render on every frame while a song plays (#457).
 */
export function useShowModeOnDemand(): ShowModeApi {
  const core = useShowModeCore()
  const api: Record<string, unknown> = { ...core }
  Object.defineProperty(api, 'elapsedMs', { get: core.elapsedNow, enumerable: true })
  return api as unknown as ShowModeApi
}

/** Everything of useShowMode() but the per-frame `elapsedMs` - `elapsedNow()` reads it when asked,
 * so the caller re-renders on song and state changes only (#457). */
export function useShowModeCore(): Omit<ShowModeApi, 'elapsedMs'> & { elapsedNow: () => number | null } {
  const mode = useAppModeStore((state) => state.mode)
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)

  const gigQueue = useQueue()
  const practiceQueue = usePracticeQueue()
  const gigPlaybackStatus = useShowStateStore((state) => state.state.playbackStatus)
  const gigDrives = useShowStateStore(drivesAutomation)
  const gigTrackOverride = useShowStateStore((state) => state.state.trackOverride)
  const gigLiveTempoAdjustPercent = useShowStateStore((state) => state.state.liveTempoAdjustPercent)
  const gigClickTrackOverride = useShowStateStore((state) => state.state.clickTrackOverride)
  const gigClickExtendMs = useShowStateStore((state) => state.state.clickExtendMs)
  const gigTrackEnded = useShowStateStore((state) => state.state.trackEnded === true)
  const practiceState = usePracticeStateStore((state) => state.byWorkspace[workspaceId] ?? DEFAULT_PRACTICE_STATE)
  const gigStartedAt = useShowStateStore((state) => state.state.playbackStartedAt)
  const gigAccumulatedMs = useShowStateStore((state) => state.state.playbackAccumulatedMs)
  const gigJump = useShowStateStore((state) => state.state.playbackJump ?? null)
  const gigLoop = useShowStateStore((state) => state.state.playbackLoop ?? null)

  if (mode === 'practice') {
    return {
      mode,
      queue: practiceQueue,
      elapsedNow: () => practiceElapsedMsNow(workspaceId),
      playbackStatus: practiceState.playbackStatus,
      trackOverride: practiceState.trackOverride,
      liveTempoAdjustPercent: 0,
      setLiveTempoAdjustPercent: () => {},
      nudgeLiveTempoAdjustPercent: () => {},
      clickTrackOverride: practiceState.clickTrackOverride,
      setClickTrackOverride: practiceSetClickTrackOverride,
      clickExtendMs: practiceState.clickExtendMs,
      canControl: true,
      drivesAutomation: true,
      play: practicePlaySong,
      pause: practicePauseSong,
      stop: practiceStopSong,
      stopAtTrackEnd: practiceStopSongAtTrackEnd,
      trackEnded: practiceState.trackEnded === true,
      reset: practiceResetSong,
      next: practiceAdvanceNext,
      previous: practiceAdvancePrevious,
      setTrackOverride: practiceSetTrackOverride,
      variantOverride: practiceState.variantOverride,
      setVariantOverride: practiceSetVariantOverride,
      transport: practiceTransportOf(practiceState),
      sectionLoop: practiceState.playbackLoop ?? null,
    }
  }

  return {
    mode,
    queue: gigQueue,
    elapsedNow: gigElapsedMsNow,
    playbackStatus: gigPlaybackStatus,
    trackOverride: gigTrackOverride,
    liveTempoAdjustPercent: gigLiveTempoAdjustPercent,
    setLiveTempoAdjustPercent: (percent) => void setLiveTempoAdjustPercent(percent),
    nudgeLiveTempoAdjustPercent: (deltaPercent) => void nudgeLiveTempoAdjustPercent(deltaPercent),
    clickTrackOverride: gigClickTrackOverride,
    setClickTrackOverride: (override) => void setClickTrackOverride(override),
    clickExtendMs: gigClickExtendMs,
    canControl: gigQueue.isMaster,
    drivesAutomation: gigDrives,
    play: playSong,
    pause: pauseSong,
    stop: stopSong,
    stopAtTrackEnd: stopSongAtTrackEnd,
    trackEnded: gigTrackEnded,
    reset: resetSong,
    next: advanceToNextSong,
    previous: advanceToPreviousSong,
    setTrackOverride: (trackId) => void setTrackOverride(trackId),
    variantOverride: null,
    setVariantOverride: null,
    transport: { status: gigPlaybackStatus, startedAt: gigStartedAt, accumulatedMs: gigAccumulatedMs, jump: gigJump },
    sectionLoop: gigLoop,
  }
}
