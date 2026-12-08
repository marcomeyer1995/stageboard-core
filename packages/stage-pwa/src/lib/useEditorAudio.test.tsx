import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { create } from 'zustand'
import { useEditorAudio } from './useEditorAudio'
import { startClick } from './clickEngine'
import { startNativeEngineClick } from './engine/nativeEngineClick'
import { loadNativeTrack, unloadNativeTrack } from './engine/nativeEngineTrack'
import { useNativeAnnouncements } from './engine/nativeEngineVoice'
import { useEditorTrackAudio } from './useEditorTrackAudio'
import { useEngineHolderStore, __resetNativeEngineSessionForTests } from './engine/nativeEngineSession'
import { useNativeTrackStore } from './engine/nativeTrackStore'
import { useClockStore } from '../store/useClockStore'
import type { LevelPoint } from './playbackCues'

vi.mock('pouchdb-browser', () => ({ default: class FakePouchDB {} }))
const native = vi.hoisted(() => ({ calls: [] as unknown[][] }))
vi.mock('./nativeOutput', () => {
  const record = (name: string) => (...args: unknown[]) => {
    native.calls.push([name, ...args])
    return Promise.resolve({})
  }
  return {
    useNativeOutputStore: create(() => ({ state: 'on', delayMs: 30, engineGen: 1 })),
    nativeEngine: new Proxy({}, { get: (_, name: string) => record(name) }),
  }
})
vi.mock('./latencyCompensation', () => ({ useAudioOutputLatencyMs: () => 45 }))
vi.mock('./clickEngine', () => ({ startClick: vi.fn(), stopClick: vi.fn() }))
vi.mock('./engine/nativeEngineClick', () => ({ startNativeEngineClick: vi.fn(), stopNativeEngineClick: vi.fn(), wantsNativeClick: () => true }))
vi.mock('./engine/nativeEngineVoice', () => ({ useNativeAnnouncements: vi.fn(() => false), wantsNativeVoice: () => true }))
vi.mock('./useAnnouncementDriver', () => ({ usePlayAnnouncements: vi.fn() }))
vi.mock('./useEditorTrackAudio', () => ({ useEditorTrackAudio: vi.fn(() => false), useEditorMayTakeAudio: () => show.status === 'stopped' }))
vi.mock('./engine/nativeEngineTrack', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadNativeTrack: vi.fn(async (variantId: string, trackId: string) => {
    const { useNativeTrackStore: store } = await import('./engine/nativeTrackStore')
    store.setState({ key: `${variantId}:${trackId}`, status: 'ready' })
    return 'ready'
  }),
  unloadNativeTrack: vi.fn(),
  wantsNativeTrack: () => true,
}))
const show = vi.hoisted(() => ({ status: 'stopped' }))
vi.mock('../store/useShowStateStore', () => ({
  useShowStateStore: (select: (state: unknown) => unknown) => select({ state: { playbackStatus: show.status } }),
}))
vi.mock('../store/usePracticeStateStore', () => ({
  usePracticeStateStore: (select: (state: unknown) => unknown) => select({ byWorkspace: {} }),
  practiceTransportOf: (state: { status: string }) => ({ status: state.status }),
}))
vi.mock('../store/useWorkspaceStore', () => ({ useWorkspaceStore: (select: (state: unknown) => unknown) => select({ activeWorkspaceId: 'ws' }) }))

const timeline = { rigid: false } as never
const base = {
  variantId: 'v1',
  trackId: 't1' as string | null,
  soloId: null as string | null,
  levelCurve: [] as LevelPoint[],
  rate: 1,
  playing: false,
  click: { on: true, timeline, clickOnAt: () => true },
  announcements: [],
  voice: {},
}
const lastClipGain = () => native.calls.filter((c) => c[0] === 'clipGain').map((c) => c[2]).slice(-1)[0]

describe('useEditorAudio (#1088: the editor on the native engine)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    native.calls = []
    show.status = 'stopped'
    __resetNativeEngineSessionForTests()
    useNativeTrackStore.setState({ key: null, status: 'idle' })
    const { useNativeOutputStore } = await import('./nativeOutput')
    useNativeOutputStore.setState({ state: 'on' })
  })

  it('takes the engine from the show, plays the track there and the element keeps only the clock', async () => {
    const { result } = renderHook((props) => useEditorAudio(props), { initialProps: base })
    expect(useEngineHolderStore.getState().editor).toBe(true)
    await waitFor(() => expect(result.current).toBe(true))
    expect(loadNativeTrack).toHaveBeenCalledWith('v1', 't1')
    expect(lastClipGain()).toBe(1)
    expect(vi.mocked(useEditorTrackAudio).mock.lastCall![0].trackId).toBeNull()
  })

  it('the click from the engine on the editor\'s clock, played the output latency ahead', async () => {
    const { rerender } = renderHook((props) => useEditorAudio(props), { initialProps: base })
    act(() => {
      useClockStore.getState().seek(5000)
      useClockStore.getState().start()
    })
    rerender({ ...base, playing: true })
    expect(startNativeEngineClick).toHaveBeenCalled()
    expect(startClick).not.toHaveBeenCalled()
    const state = vi.mocked(startNativeEngineClick).mock.lastCall![0]()
    expect(state.transport).toMatchObject({ status: 'playing', accumulatedMs: 5000, rate: 1 })
    expect(state.outputLatencyMs).toBe(45)
    // The caller's clickOnAt itself, the same on every poll - a new one sends all beats again.
    const getState = vi.mocked(startNativeEngineClick).mock.lastCall![0]
    expect(getState().clickOnAt).toBe(base.click.clickOnAt)
    expect(getState().clickOnAt).toBe(getState().clickOnAt)
    act(() => useClockStore.getState().stop())
  })

  it('slowed, with level cues or a soloed stem the engine steps aside and Web Audio plays the track', async () => {
    const { result, rerender } = renderHook((props) => useEditorAudio(props), { initialProps: base })
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ ...base, rate: 0.75 })
    expect(lastClipGain()).toBe(0)
    expect(vi.mocked(useEditorTrackAudio).mock.lastCall![0]).toMatchObject({ trackId: 't1', outputLatencyMs: 45 })
    rerender({ ...base, levelCurve: [{ timeMs: 0, gain: 0 }] })
    expect(lastClipGain()).toBe(0)
    rerender({ ...base, soloId: 'stem-guitar' })
    expect(vi.mocked(useEditorTrackAudio).mock.lastCall![0].trackId).toBe('stem-guitar')
  })

  it('announcements in the engine on the editor\'s clock', () => {
    const words = [{ text: 'Chorus', atMs: 1000 }]
    renderHook(() => useEditorAudio({ ...base, announcements: words as never }))
    const [items, , clock] = vi.mocked(useNativeAnnouncements).mock.lastCall!
    expect(items).toBe(words)
    expect(clock).toBeDefined()
  })

  it('leaves the engine to the show while it plays, and lets go on leaving the editor', async () => {
    show.status = 'playing'
    const { rerender, unmount } = renderHook((props) => useEditorAudio(props), { initialProps: base })
    expect(useEngineHolderStore.getState().editor).toBe(false)
    expect(loadNativeTrack).not.toHaveBeenCalled()
    rerender({ ...base, playing: true })
    expect(startClick).toHaveBeenCalled()
    expect(startNativeEngineClick).not.toHaveBeenCalled()
    show.status = 'stopped'
    rerender({ ...base })
    await waitFor(() => expect(loadNativeTrack).toHaveBeenCalled())
    unmount()
    expect(useEngineHolderStore.getState().editor).toBe(false)
    expect(unloadNativeTrack).toHaveBeenCalled()
  })

  it('without the native output: everything in Web Audio, nothing taken from the show', async () => {
    const { useNativeOutputStore } = await import('./nativeOutput')
    useNativeOutputStore.setState({ state: 'off' })
    const { rerender } = renderHook((props) => useEditorAudio(props), { initialProps: base })
    expect(useEngineHolderStore.getState().editor).toBe(false)
    rerender({ ...base, playing: true })
    expect(startClick).toHaveBeenCalled()
    expect(vi.mocked(startClick).mock.lastCall![0]().outputLatencyMs).toBe(45)
    expect(vi.mocked(useEditorTrackAudio).mock.lastCall![0].trackId).toBe('t1')
  })
})
