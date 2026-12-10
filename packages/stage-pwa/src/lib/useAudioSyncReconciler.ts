import { useEffect, useMemo } from 'react'
import { cacheKey } from './audioCache'
import { clockLockedFirst, isClockLockedFirst } from './clockSync'
import { scheduleReconcileAudioCache } from './audioStorageManager'
import { resolveTrackForEntry } from './computeQueue'
import { useQueue } from './queue'
import { useRigCheckTrackKey } from './rigCheck'
import { useAudioPinsStore } from '../store/useAudioPinsStore'
import { useAudioSyncStore } from '../store/useAudioSyncStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useStemPlaybackStore } from '../store/useStemPlaybackStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

/**
 * Mounted once in App.tsx alongside the workspace-resource effects. Re-runs the cache
 * reconciliation whenever anything it depends on changes - the sync mode, the pinned songs,
 * the active setlist, or the catalog itself (a track can be added/removed at any time).
 *
 * Also always keeps whatever song is currently active in the (Gig-mode) queue cached, regardless
 * of sync mode - see computeTargetKeys's own doc comment for why: a reload must never depend on
 * a live network fetch for a song that's already playing.
 *
 * Goes through `scheduleReconcileAudioCache` (not `reconcileAudioCache` directly) - this effect
 * can fire many times in quick succession during PouchDB's initial sync, as `variants`/
 * `activeSetlist` arrive incrementally; without coalescing, each firing started its own full
 * catalog reconciliation, and several of them ended up racing each other, redundantly
 * re-downloading the same tracks in parallel (found live, 2026-09-16).
 */
export function useAudioSyncReconciler(workspaceId: string) {
  // A device that hosts the band keeps the tracks it serves apart from this cache (native files, #781): what it plays follows
  // its sync mode like on every device, and evicting here never takes a file the host serves.
  const mode = useAudioSyncStore((state) => state.modeFor(workspaceId))
  const stemMode = useAudioSyncStore((state) => state.stemModeFor(workspaceId))
  const pinnedSongIds = useAudioPinsStore((state) => state.pinsFor(workspaceId))
  const variants = useSongVariantsStore((state) => state.variants)
  const { activeSetlist, currentEntry, currentVariant } = useQueue()
  const trackOverride = useShowStateStore((state) => state.state.trackOverride)
  const currentTrack = resolveTrackForEntry(currentEntry, currentVariant, trackOverride)

  // The stems practiced right now (docs/22 §3) - otherwise stems are never cached.
  const stemKeys = useStemPlaybackStore((state) => state.cacheKeys)

  // While a Rig-Check run is open, every device loads its track before Start (#464, docs/24 §3).
  const rigCheckKey = useRigCheckTrackKey()

  // A band without a host (founded or restored on this device alone, #1126) has its audio nowhere else: nothing to fetch, and
  // evicting would lose it for good - until a host takes the files over, this device keeps all of them.
  const hostless = useWorkspaceStore((state) => !state.workspaces.find((w) => w.id === workspaceId)?.username)

  const alwaysKeepKeys = useMemo(() => {
    const keys = new Set<string>(stemKeys)
    if (currentVariant && currentTrack) keys.add(cacheKey(currentVariant.id, currentTrack.id, currentTrack.fileRev))
    if (rigCheckKey) keys.add(rigCheckKey)
    return keys
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVariant?.id, currentTrack?.id, currentTrack?.fileRev, stemKeys, rigCheckKey])

  useEffect(() => {
    if (hostless) return
    // At app start the clock locks first: downloads on the same connection hold up the time requests.
    const reconcile = () => scheduleReconcileAudioCache(mode, variants, activeSetlist, pinnedSongIds, alwaysKeepKeys, stemMode)
    if (isClockLockedFirst()) {
      reconcile()
      return
    }
    let cancelled = false
    void clockLockedFirst().then(() => {
      if (!cancelled) reconcile()
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId, hostless, mode, stemMode, variants, activeSetlist, pinnedSongIds, alwaysKeepKeys])
}
