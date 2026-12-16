import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { PlaybackStatus } from 'shared-types'
import type { SectionJump, TransportState } from '../lib/playbackTransport'

/** Practice mode's local echo of the handful of ShowState fields the queue/transport actually
 * need - never the real, synced ShowState (useAppModeStore.ts explains why). Keyed by
 * workspace, same `byWorkspace` pattern as useActiveProfileStore.ts, so switching bands while
 * practicing doesn't point at a foreign position. */
export interface PracticeState {
  activeSetlistId: string | null
  activeEntryId: string | null
  /** Without a setlist: the order to work through the catalog in (song ids) - the Bibliothek's
   * sort when "Üben" was tapped in "Alle Songs" (#1102). Absent or null: catalog order. */
  catalogOrder?: string[] | null
  /** Which track to play for the current entry, overriding SetlistEntry.trackId - purely a
   * personal choice here (only this device's speakers are ever affected), unlike
   * ShowState.trackOverride's Master-gated, shared equivalent for Gig mode. */
  trackOverride: string | null
  /** Which variant of the current song to practice, overriding the entry's own pick (or the
   * song's default variant) - the only way to reach a non-default variant without an active
   * setlist, whose catalog entries all carry `variantId: null`. Personal and local, like
   * `trackOverride`; reset together with it whenever the current entry changes. Gig mode has no
   * equivalent: there the variant is the setlist's, a band-wide choice. */
  variantOverride: string | null
  /** Force-on/off for the Click Generator (#25) during this practice session, overriding the
   * song's own `clickTrackEnabled` default - purely a personal choice here, unlike
   * ShowState.clickTrackOverride's Master-gated, shared equivalent for Gig mode. Training with
   * a fixed rhythm is exactly what solo practice is for, so this needs no gating at all. */
  clickTrackOverride: 'on' | 'off' | null
  /** How far (ms) the current entry's auto-stop point (#231) has been pushed forward by the
   * live bar-extend trigger - Practice mode's local, ungated equivalent of ShowState's
   * `clickExtendMs` (no Master-Token to gate here, same reasoning `clickTrackOverride` above
   * already documents). */
  clickExtendMs: number
  /** Practice-mode twin of ShowState.trackEnded (#27). */
  trackEnded?: boolean
  playbackStatus: PlaybackStatus
  playbackStartedAt: number | null
  playbackAccumulatedMs: number
  /** A queued or just-passed section jump (#479) - Solo's twin of ShowState.playbackJump, `at` in
   * this device's own clock (Date.now). */
  playbackJump?: SectionJump | null
  /** The section repeating until released (#479) - Solo's twin of ShowState.playbackLoop. */
  playbackLoop?: PracticeLoop | null
  /** How fast song time runs (#683, the loop trainer) - absent or 1: the song's own tempo. */
  playbackRate?: number
}

/** A repeating range in Solo Üben: a section (#479) or the loop trainer's own range (#683). The
 * trainer adds the speed of every pass (`rates`, the last one holds) and which pass is playing. */
export interface PracticeLoop {
  startMs: number
  endMs: number
  label?: string
  rates?: number[]
  pass?: number
  /** The loop trainer's count-in (#1145): the first pass starts at `fromMs`, bars before A on the
   * grid, and the click plays from there to A whether it is on or not. `bars` is how many count-in
   * bars the click's timeline needs before bar 1 (a loop near the song's start). */
  countIn?: { fromMs: number; bars: number }
}

export const DEFAULT_PRACTICE_STATE: PracticeState = {
  activeSetlistId: null,
  activeEntryId: null,
  trackOverride: null,
  variantOverride: null,
  clickTrackOverride: null,
  clickExtendMs: 0,
  playbackStatus: 'stopped',
  playbackStartedAt: null,
  playbackAccumulatedMs: 0,
  playbackJump: null,
  playbackLoop: null,
}

/** A slowed loop-trainer session (#683) - the whole session, also its 100 % passes, so what plays
 * the track (and the stretch's delay) never changes mid-loop. At the song's own tempo: false. */
export function practiceStretched(state: PracticeState | undefined): boolean {
  return (state?.playbackRate ?? 1) !== 1 || (state?.playbackLoop?.rates ?? []).some((rate) => rate !== 1)
}

/** The transport slice of a practice state - Solo's twin of playbackTransport's `transportOf`. */
export function practiceTransportOf(state: PracticeState): TransportState {
  return {
    status: state.playbackStatus,
    startedAt: state.playbackStartedAt,
    accumulatedMs: state.playbackAccumulatedMs,
    jump: state.playbackJump ?? null,
    ...(state.playbackRate !== undefined && state.playbackRate !== 1 ? { rate: state.playbackRate } : {}),
  }
}

interface PracticeStateStore {
  byWorkspace: Record<string, PracticeState>
  get: (workspaceId: string) => PracticeState
  patch: (workspaceId: string, patch: Partial<PracticeState>) => void
}

export const usePracticeStateStore = create<PracticeStateStore>()(
  persist(
    (set, get) => ({
      byWorkspace: {},
      get: (workspaceId) => get().byWorkspace[workspaceId] ?? DEFAULT_PRACTICE_STATE,
      patch: (workspaceId, patch) =>
        set((state) => ({
          byWorkspace: {
            ...state.byWorkspace,
            [workspaceId]: { ...(state.byWorkspace[workspaceId] ?? DEFAULT_PRACTICE_STATE), ...patch },
          },
        })),
    }),
    {
      name: 'stageboard-practice-state',
      version: 3,
    },
  ),
)
