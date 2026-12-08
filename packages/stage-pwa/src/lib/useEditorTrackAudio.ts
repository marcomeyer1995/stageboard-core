import { useEffect, useRef, useState } from 'react'
import type { LevelPoint } from './playbackCues'
import { loadStems, setStemGains, setStemLevelCurve, setStemsStretched, stemsStretched, syncStems, unloadStems } from './stemEngine'
import { prepareStretch, stretchLatencyMs } from './mixStretch'
import { getSharedAudioContext } from './sharedAudioContext'
import { webAudioTrackEnabled } from './webAudioTrackEngine'
import { useFrameLoop } from './useFrameLoop'
import { useShowStateStore } from '../store/useShowStateStore'
import { practiceTransportOf, usePracticeStateStore } from '../store/usePracticeStateStore'
import { useStemPlaybackStore } from '../store/useStemPlaybackStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

interface EditorTrack {
  variantId: string
  /** The track (or the soloed stem) to hear; null: no track. */
  trackId: string | null
  /** The song's track level from its playback cues (#485). */
  levelCurve: readonly LevelPoint[]
  /** Playback speed, 1 = normal - slowed down with the pitch kept, as Solo's loop trainer. */
  rate: number
  playing: boolean
  /** Song time now (ms), null while not playing - the same clock the click reads. */
  elapsedNow: () => number | null
}

/**
 * Plays the editor's track through Web Audio, on the same AudioContext and the same song clock as
 * the click (2026-12-08, Lenovo): the `<audio>` element goes out through Android's own media path
 * with its own, unknown latency and its own loudness, so the grid looked right but the click was
 * audibly off the track. The element still runs (silent) and drives the song clock - the playhead,
 * seeks and taps stay as they were; only what is heard moves.
 *
 * Through Solo's stem engine, the one that also plays slowed with the pitch kept (mixStretch.ts) -
 * so 75 % and 50 % sound like 100 %, only slower. The Solo driver steps aside while the editor
 * holds it (`heldByEditor`) and loads its song again afterwards. Not while a show or Solo plays,
 * not with the Web Audio track switched off on this device.
 *
 * Returns whether the engine plays the track - the caller then keeps the element silent.
 */
export function useEditorTrackAudio({ variantId, trackId, levelCurve, rate, playing, elapsedNow }: EditorTrack): boolean {
  const showIdle = useShowStateStore((state) => state.state.playbackStatus === 'stopped')
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const soloIdle = usePracticeStateStore((state) => {
    const practice = state.byWorkspace[workspaceId]
    return !practice || practiceTransportOf(practice).status === 'stopped'
  })
  const key = webAudioTrackEnabled() && showIdle && soloIdle && trackId ? `${variantId}:${trackId}` : null
  const held = key !== null

  // Take the engine; the Solo driver lets go of it first (its status goes 'off').
  useEffect(() => {
    if (!held) return
    useStemPlaybackStore.setState({ heldByEditor: true })
    return () => {
      unloadStems()
      setStemsStretched(false)
      setStemLevelCurve([])
      useStemPlaybackStore.setState({ heldByEditor: false })
    }
  }, [held])
  const soloLetGo = useStemPlaybackStore((state) => state.heldByEditor && state.status === 'off')

  const [readyKey, setReadyKey] = useState<string | null>(null)
  useEffect(() => {
    if (!key || !trackId || !soloLetGo) return
    let cancelled = false
    setStemGains(new Map([[trackId, 1]]))
    void loadStems(variantId, [trackId]).then((ok) => {
      if (!cancelled && ok) setReadyKey(key)
    })
    return () => {
      cancelled = true
      setReadyKey(null)
    }
  }, [key, variantId, trackId, soloLetGo])
  const engaged = key !== null && readyKey === key

  useEffect(() => {
    if (engaged) setStemLevelCurve(levelCurve)
  }, [engaged, levelCurve])

  // Slowed: through the time stretch, pitch kept (loaded once, a moment on the Fire).
  const slowed = rate !== 1
  useEffect(() => {
    if (!engaged) return
    if (!slowed) {
      setStemsStretched(false)
      return
    }
    let cancelled = false
    void prepareStretch(getSharedAudioContext()).then(() => !cancelled && setStemsStretched(true))
    return () => {
      cancelled = true
    }
  }, [engaged, slowed])

  // Through the stretch the track comes out later - played that much earlier (song time runs at `rate`).
  const latest = useRef({ elapsedNow, rate })
  latest.current = { elapsedNow, rate }
  const sync = () => {
    if (!engaged) return
    syncStems(
      () => {
        const elapsed = latest.current.elapsedNow()
        return elapsed === null ? null : elapsed + (stemsStretched() ? stretchLatencyMs() * latest.current.rate : 0)
      },
      playing,
      () => null,
      () => latest.current.rate,
    )
  }
  // Once on every change (play, pause, ready, speed), every frame while playing - the latest `sync`.
  const syncRef = useRef(sync)
  syncRef.current = sync
  useEffect(() => syncRef.current(), [engaged, playing, rate])
  useFrameLoop(sync, engaged && playing)

  return engaged
}
