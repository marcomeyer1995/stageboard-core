import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditorTrackAudio } from './useEditorTrackAudio'
import { loadStems, setStemLevelCurve, setStemsStretched, syncStems, unloadStems } from './stemEngine'
import { prepareStretch } from './mixStretch'
import { useStemPlaybackStore } from '../store/useStemPlaybackStore'

vi.mock('./stemEngine', () => ({
  loadStems: vi.fn(async () => true),
  setStemGains: vi.fn(),
  setStemLevelCurve: vi.fn(),
  setStemsStretched: vi.fn(),
  stemsStretched: vi.fn(() => false),
  syncStems: vi.fn(() => ({ blocked: false })),
  unloadStems: vi.fn(),
}))
vi.mock('./mixStretch', () => ({ prepareStretch: vi.fn(async () => ({})), stretchLatencyMs: () => 100 }))
vi.mock('./sharedAudioContext', () => ({ getSharedAudioContext: vi.fn(() => ({})) }))
const engine = vi.hoisted(() => ({ enabled: true }))
vi.mock('./webAudioTrackEngine', () => ({ webAudioTrackEnabled: () => engine.enabled }))
const show = vi.hoisted(() => ({ status: 'stopped' }))
vi.mock('../store/useShowStateStore', () => ({
  useShowStateStore: (select: (state: unknown) => unknown) => select({ state: { playbackStatus: show.status } }),
}))
const solo = vi.hoisted(() => ({ playing: false, paused: false }))
vi.mock('../store/usePracticeStateStore', () => ({
  usePracticeStateStore: (select: (state: unknown) => unknown) => select({ byWorkspace: { ws: { status: solo.playing ? 'playing' : solo.paused ? 'paused' : 'stopped' } } }),
  practiceTransportOf: (state: { status: string }) => ({ status: state.status }),
}))
vi.mock('../store/useWorkspaceStore', () => ({ useWorkspaceStore: (select: (state: unknown) => unknown) => select({ activeWorkspaceId: 'ws' }) }))

const base = { variantId: 'v1', trackId: 't1' as string | null, levelCurve: [], rate: 1, playing: false, elapsedNow: () => 1000 }

describe('useEditorTrackAudio (click and track on one clock, 2026-12-08)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    engine.enabled = true
    show.status = 'stopped'
    solo.playing = false
    solo.paused = false
    useStemPlaybackStore.setState({ status: 'off', heldByEditor: false })
  })

  it('holds the stem engine, loads the track once Solo let go, and keeps it on the song clock', async () => {
    const { result, rerender } = renderHook((props) => useEditorTrackAudio(props), { initialProps: base })
    expect(useStemPlaybackStore.getState().heldByEditor).toBe(true)
    await waitFor(() => expect(result.current).toBe(true))
    expect(loadStems).toHaveBeenCalledWith('v1', ['t1'])
    rerender({ ...base, playing: true })
    expect(syncStems).toHaveBeenLastCalledWith(expect.any(Function), true, expect.any(Function), expect.any(Function))
    const elapsed = vi.mocked(syncStems).mock.lastCall![0]
    expect(elapsed()).toBe(1000)
  })

  it('plays the output latency ahead, as the click - in song time at the speed (#1088)', async () => {
    const { result, rerender } = renderHook((props) => useEditorTrackAudio(props), { initialProps: { ...base, outputLatencyMs: 40 } })
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ ...base, outputLatencyMs: 40, playing: true })
    expect(vi.mocked(syncStems).mock.lastCall![0]()).toBe(1040)
  })

  it('a Solo session left on pause doesn\'t keep the editor on the element (Lenovo, 2026-12-08)', async () => {
    solo.paused = true
    const { result } = renderHook(() => useEditorTrackAudio(base))
    await waitFor(() => expect(result.current).toBe(true))
  })

  it('waits while Solo still holds the engine', async () => {
    useStemPlaybackStore.setState({ status: 'ready' })
    renderHook(() => useEditorTrackAudio(base))
    await act(async () => {})
    expect(loadStems).not.toHaveBeenCalled()
    act(() => useStemPlaybackStore.setState({ status: 'off' }))
    await waitFor(() => expect(loadStems).toHaveBeenCalledWith('v1', ['t1']))
  })

  it('a soloed stem is loaded instead of the track', async () => {
    const { rerender } = renderHook((props) => useEditorTrackAudio(props), { initialProps: base })
    rerender({ ...base, trackId: 'stem-guitar' })
    await waitFor(() => expect(loadStems).toHaveBeenLastCalledWith('v1', ['stem-guitar']))
  })

  it('slowed: through the time stretch (pitch kept), played earlier by its delay', async () => {
    const { result, rerender } = renderHook((props) => useEditorTrackAudio(props), { initialProps: base })
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ ...base, rate: 0.75, playing: true })
    await waitFor(() => expect(setStemsStretched).toHaveBeenLastCalledWith(true))
    expect(prepareStretch).toHaveBeenCalled()
    const { stemsStretched } = await import('./stemEngine')
    vi.mocked(stemsStretched).mockReturnValue(true)
    rerender({ ...base, rate: 0.75, playing: true, elapsedNow: () => 2000 })
    const [elapsed, , , rate] = vi.mocked(syncStems).mock.lastCall!
    expect(elapsed()).toBe(2075)
    expect(rate!()).toBe(0.75)
    vi.mocked(stemsStretched).mockReturnValue(false)
  })

  it('leaves the track to the element while a show or Solo plays, or with the Web Audio track off', async () => {
    for (const setup of [() => (show.status = 'playing'), () => (solo.playing = true), () => (engine.enabled = false)]) {
      vi.clearAllMocks()
      setup()
      const { result, unmount } = renderHook(() => useEditorTrackAudio(base))
      await act(async () => {})
      expect(result.current).toBe(false)
      expect(useStemPlaybackStore.getState().heldByEditor).toBe(false)
      expect(loadStems).not.toHaveBeenCalled()
      unmount()
      show.status = 'stopped'
      solo.playing = false
      engine.enabled = true
    }
  })

  it('gives the engine back when the editor leaves', async () => {
    const { result, unmount } = renderHook(() => useEditorTrackAudio({ ...base, levelCurve: [{ timeMs: 0, gain: 0.5 }] }))
    await waitFor(() => expect(result.current).toBe(true))
    expect(setStemLevelCurve).toHaveBeenCalledWith([{ timeMs: 0, gain: 0.5 }])
    unmount()
    expect(unloadStems).toHaveBeenCalled()
    expect(setStemLevelCurve).toHaveBeenLastCalledWith([])
    expect(useStemPlaybackStore.getState().heldByEditor).toBe(false)
  })
})
