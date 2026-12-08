import { useEffect, useMemo, useRef } from 'react'
import type { Announcement } from './announcements'
import type { ClickTimeline } from './beatGrid'
import { startClick, stopClick, type ClickEngineState } from './clickEngine'
import type { LevelPoint } from './playbackCues'
import type { TransportState } from './playbackTransport'
import type { ClipVoice } from './speechClips'
import { mixGain, useOutputPlanStore } from './audioMix'
import { useAudioOutputLatencyMs } from './latencyCompensation'
import { nativeEngine, useNativeOutputStore } from './nativeOutput'
import { usePlayAnnouncements } from './useAnnouncementDriver'
import { useEditorMayTakeAudio, useEditorTrackAudio } from './useEditorTrackAudio'
import { startNativeEngineClick, stopNativeEngineClick, wantsNativeClick } from './engine/nativeEngineClick'
import { feedsOf, runEngineUser, useEngineHolderStore, type EngineClockSource } from './engine/nativeEngineSession'
import { TRACK_CLIP, engineTakesTrack, loadNativeTrack, unloadNativeTrack, wantsNativeTrack } from './engine/nativeEngineTrack'
import { useNativeAnnouncements, wantsNativeVoice } from './engine/nativeEngineVoice'
import { useNativeTrackStore } from './engine/nativeTrackStore'
import { ENGINE_BUS } from './engine/wasmEngine'
import { useClockStore } from '../store/useClockStore'

interface EditorAudio {
  variantId: string
  /** The song's track; null: none. */
  trackId: string | null
  /** A soloed stem instead of the whole track; null: the track. */
  soloId: string | null
  /** The track's level from its playback cues (#485). */
  levelCurve: readonly LevelPoint[]
  /** Playback speed, 1 = normal - slowed down with the pitch kept for tapping. */
  rate: number
  playing: boolean
  /** `timeline` and `clickOnAt` new only when they change - each new one sends the click's beats again. */
  click: { on: boolean; timeline: ClickTimeline; clickOnAt: (songMs: number) => boolean }
  announcements: Announcement[]
  voice: ClipVoice
}

/** The editor's clock (useClockStore, kept on the element's position by useTrackClock.ts) as a transport on this device's clock. */
export function editorTransport(): TransportState {
  const clock = useClockStore.getState()
  if (clock.isRunning && clock.startedAt !== null) return { status: 'playing', startedAt: clock.startedAt, accumulatedMs: clock.accumulatedMs, rate: clock.rate }
  return { status: 'paused', startedAt: null, accumulatedMs: clock.getElapsedMs(), rate: clock.rate }
}

/**
 * Everything the timeline editor plays - click, track, announcements - on one path (#1088):
 *
 * - **Native output on** (the Android app): in the engine core, like the Gig and Solo Üben, on the
 *   editor's own clock. The editor takes the engine only while no show runs and Solo doesn't play; their
 *   drivers step aside meanwhile (`useEngineHolderStore`). What the engine can't do yet stays in
 *   Web Audio: a slowed track (it would resample, the pitch drops), a track with level cues, a
 *   soloed stem - Solo's stem engine plays those (useEditorTrackAudio.ts).
 * - **Otherwise** (browser, iOS, native output off or failed): Web Audio - the click's
 *   scheduler, the stem engine, the announcements' scheduler.
 *
 * Every path plays `outputLatencyMs` ahead, as in the show - so what is heard is where the playhead
 * is, and a tap lands where it was heard. Before, the editor played without it: click, track and
 * words agreed with each other, but all of them a device's output latency behind the playhead.
 *
 * The `<audio>` element only keeps the clock; returns whether something else plays the track
 * (the element is then silent).
 */
export function useEditorAudio({ variantId, trackId, soloId, levelCurve, rate, playing, click, announcements, voice }: EditorAudio): boolean {
  const mayTake = useEditorMayTakeAudio()
  const nativeOn = useNativeOutputStore((state) => state.state === 'on')
  const outputLatencyMs = useAudioOutputLatencyMs()
  const latest = useRef({ outputLatencyMs, rate, click, playing })
  latest.current = { outputLatencyMs, rate, click, playing }

  const clock: EngineClockSource = useMemo(() => ({ transport: editorTransport, now: Date.now, outputLatencyMs: () => latest.current.outputLatencyMs }), [])
  const elapsedNow = () => (latest.current.playing ? useClockStore.getState().getElapsedMs() : null)

  // Take the engine; the show's drivers let go of it first.
  const holds = nativeOn && mayTake
  useEffect(() => {
    if (!holds) return
    useEngineHolderStore.setState({ editor: true })
    return () => useEngineHolderStore.setState({ editor: false })
  }, [holds])
  const holding = useEngineHolderStore((state) => state.editor) && holds

  // --- Track ---
  const engineTrackId = holding && wantsNativeTrack() ? trackId : null
  useEffect(() => {
    if (!engineTrackId) return
    void loadNativeTrack(variantId, engineTrackId)
    return () => unloadNativeTrack()
  }, [variantId, engineTrackId])
  const loaded = useNativeTrackStore((state) => engineTrackId !== null && state.status === 'ready' && state.key === `${variantId}:${engineTrackId}`)
  const engineTrack = loaded && soloId === null && engineTakesTrack(levelCurve, rate !== 1)
  useEffect(() => {
    if (!loaded) return
    return runEngineUser('track', clock, () => {
      nativeEngine.gain(ENGINE_BUS.track, mixGain('track'))
      const [left, right] = feedsOf(useOutputPlanStore.getState().plan.track)
      nativeEngine.feeds(ENGINE_BUS.track, left, right)
    })
  }, [loaded, clock])
  useEffect(() => {
    if (!loaded) return
    nativeEngine.clipGain(TRACK_CLIP, engineTrack ? 1 : 0)
    return () => nativeEngine.clipGain(TRACK_CLIP, 0)
  }, [loaded, engineTrack])
  // What the engine doesn't play, Web Audio does - at once when the speed or a cue changes.
  const webTrack = useEditorTrackAudio({
    variantId,
    trackId: engineTrack || !trackId ? null : (soloId ?? trackId),
    levelCurve,
    rate,
    playing,
    elapsedNow,
    outputLatencyMs,
  })

  // --- Click ---
  const nativeClick = holding && wantsNativeClick()
  useEffect(() => {
    if (!click.on || !playing) return
    const getState = (): ClickEngineState => ({
      elapsedMs: elapsedNow(),
      timeline: latest.current.click.timeline,
      playbackRate: latest.current.rate,
      // The caller's own function, not a new one per call: a new one sends all beats again.
      clickOnAt: latest.current.click.clickOnAt,
      outputLatencyMs: latest.current.outputLatencyMs,
      transportNow: Date.now,
      transport: editorTransport(),
    })
    if (nativeClick) {
      startNativeEngineClick(getState)
      return () => stopNativeEngineClick()
    }
    startClick(getState)
    return () => stopClick()
  }, [click.on, playing, nativeClick])

  // --- Announcements ---
  const inEngine = useNativeAnnouncements(holding && wantsNativeVoice() ? announcements : null, voice, clock)
  usePlayAnnouncements(announcements, voice, playing && !inEngine, elapsedNow, outputLatencyMs, null, rate)

  return engineTrack || webTrack
}
