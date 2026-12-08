import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CAPABILITIES, defaultStageMap } from 'shared-types'
import type { LogicalDevice, PluginInstallation, Song } from 'shared-types'
import { useClickOutputDriver } from './useClickOutputDriver'
import { startClick, stopClick } from './clickEngine'
import { useShowMode } from './showMode'
import { useShowStateStore } from '../store/useShowStateStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { useEngineHolderStore } from './engine/nativeEngineSession'

// Same reasoning as ClickTrackWidget.test.tsx (which these tests used to live in, before the
// actual startClick/stopClick driving moved out into this always-mounted hook - found live,
// 2026-09-10: switching away from the Live tab used to unmount ClickTrackWidget and silently
// stop the click mid-show). Mock clickEngine.ts since happy-dom (vitest.config.ts) has no real
// AudioContext.
// The stage map (docs/31 §6 step 2): not loaded by default - the old rules (roles, the master) apply.
const stageMap = vi.hoisted(() => ({ current: { loaded: false, equipment: [], setups: [] } as unknown }))
vi.mock('../store/useStageMapStore', () => ({ useStageMapStore: (select: (state: unknown) => unknown) => select(stageMap.current) }))
vi.mock('./sharedAudioContext', () => ({ holdAudioOutputAwake: vi.fn(), getSharedAudioContext: vi.fn() }))
vi.mock('./showMode', () => {
  const show = vi.fn()
  // The driver reads the clock when the engine asks (#457) - the same mocked show.
  return { useShowMode: show, useShowModeCore: () => ({ ...show(), elapsedNow: () => show()?.elapsedMs ?? null }) }
})
vi.mock('../store/useShowStateStore', () => ({ useShowStateStore: vi.fn(), drivesAutomation: (s: { isMaster?: boolean }) => s.isMaster === true }))
vi.mock('../store/usePluginsStore', () => ({ usePluginsStore: vi.fn() }))
vi.mock('../store/useLogicalDevicesStore', () => ({ useLogicalDevicesStore: vi.fn() }))
vi.mock('../store/useDeviceTransportConfigStore', () => ({ useDeviceTransportConfigStore: vi.fn() }))
vi.mock('./clickEngine', () => ({ startClick: vi.fn(), stopClick: vi.fn() }))
// Output latency compensation (#491) reads the latency-profile store (PouchDB) - none here.
vi.mock('./latencyCompensation', () => ({ useAudioOutputLatencyMs: () => 0 }))

function song(clickTrackEnabled: boolean): Song {
  return { id: 'song-1', title: 'Test Song', bpm: 120, timeSignature: '4/4', clickTrackEnabled, chordProContent: '', timecodes: [] }
}

function mockShowMode(overrides: {
  mode?: 'gig' | 'practice'
  currentSong: Song | null
  elapsedMs?: number | null
  playbackStatus?: 'playing' | 'paused' | 'stopped'
  clickTrackOverride?: 'on' | 'off' | null
}) {
  vi.mocked(useShowMode).mockReturnValue({
    mode: overrides.mode ?? 'gig',
    queue: {
      activeSetlist: null,
      orderedItems: [],
      orderedSongs: [],
      previousSong: null,
      currentSong: overrides.currentSong,
      nextSong: null,
      previousEntry: null,
      currentEntry: null,
      nextEntry: null,
      previousVariant: null,
      currentVariant: null,
      nextVariant: null,
      currentVariantIssue: null,
      nextVariantIssue: null,
      currentArrangement: overrides.currentSong,
    },
    elapsedMs: overrides.elapsedMs ?? 0,
    playbackStatus: overrides.playbackStatus ?? 'playing',
    trackOverride: null,
    liveTempoAdjustPercent: 0,
    setLiveTempoAdjustPercent: vi.fn(),
    clickTrackOverride: overrides.clickTrackOverride ?? null,
    setClickTrackOverride: vi.fn(),
    canControl: true,
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    reset: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    setTrackOverride: vi.fn(),
  } as never)
}

const DEVICE_ID = 'laptop-device'
const CLICK_LOGICAL_DEVICE_ID = 'click-output'

function mockLogicalDevices(devices: LogicalDevice[]) {
  vi.mocked(useLogicalDevicesStore).mockImplementation((selector) =>
    selector({ devices, loaded: true, init: vi.fn(), save: vi.fn(), remove: vi.fn() } as never),
  )
}

function DriverHost() {
  useClickOutputDriver()
  return null
}

beforeEach(() => {
  vi.clearAllMocks()
  stageMap.current = { loaded: false, equipment: [], setups: [] }
  vi.mocked(useShowStateStore).mockImplementation((selector) =>
    selector({ state: {}, deviceId: DEVICE_ID, isMaster: false, claimMaster: vi.fn(), applyPatch: vi.fn(), init: vi.fn() } as never),
  )
  vi.mocked(usePluginsStore).mockImplementation((selector) => selector({ installed: [] } as never))
  mockLogicalDevices([])
})

describe('useClickOutputDriver', () => {
  it('with a stage map the map decides, not the role: the default map plays on this device (2026-11-07)', () => {
    mockLogicalDevices([{ id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: 'some-other-tablet' }])
    stageMap.current = { loaded: true, ...defaultStageMap([{ id: DEVICE_ID, name: 'Laptop' }]) }
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalled()
  })

  it('a matrix without Klick plays no click, whatever the role says', () => {
    mockLogicalDevices([{ id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID }])
    const map = defaultStageMap([{ id: DEVICE_ID, name: 'Laptop' }])
    map.setups[0]!.routing[`device:${DEVICE_ID}`] = [{ from: { kind: 'virtual', virtualPortId: 'track' }, to: { kind: 'port', portId: 'speaker' } }]
    stageMap.current = { loaded: true, ...map }
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('starts the click engine when this device is the bound output, click is enabled, and the song is playing', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalled()
    expect(stopClick).not.toHaveBeenCalled()
  })

  it('stops nothing while the timeline editor holds the engine - its click is the editor\'s (#1088)', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: null, playbackStatus: 'stopped' })
    useEngineHolderStore.setState({ editor: true })
    render(<DriverHost />)
    expect(stopClick).not.toHaveBeenCalled()
    useEngineHolderStore.setState({ editor: false })
  })

  it('does not start the click engine when playback is stopped', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: null, playbackStatus: 'stopped' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('does not start the click engine when the click is off (song default, no override)', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(false), playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('does not start the click engine when the bound output is a different tablet', () => {
    mockLogicalDevices([
      {
        id: CLICK_LOGICAL_DEVICE_ID,
        name: 'Klick',
        capability: CAPABILITIES.clickTrack,
        pluginId: null,
        executionTarget: 'some-other-tablet',
      },
    ])
    mockShowMode({ currentSong: song(true), playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('does not start the click engine when force-off overrides an on-by-default song', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), clickTrackOverride: 'off', playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('still plays the click in Practice mode, off the song\'s own default', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ mode: 'practice', currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalled()
  })

  it('plays locally in Practice mode with no Hardware Setup at all - no LogicalDevice bound, and even one bound to a different tablet (Marco, 2026-09-09: practicing solo shouldn\'t require Gig-mode hardware configuration)', () => {
    mockLogicalDevices([]) // no click-track device configured anywhere
    mockShowMode({ mode: 'practice', currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    const { unmount } = render(<DriverHost />)
    expect(startClick).toHaveBeenCalled()
    unmount()

    vi.mocked(startClick).mockClear()
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: 'some-other-tablet' },
    ])
    mockShowMode({ mode: 'practice', currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalled()
  })

  it('does not start the local click engine when the device is bound through the Host/a plugin, not a specific tablet - that capability is produced by the plugin/server-side hardware, not this tab\'s own Web Audio (#148: useCapabilityRouting\'s pluginId now resolves correctly for this binding shape, but shouldPlay only ever cares about engine === \'local-mine\', so this case is unaffected either way)', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: 'stage-pc' },
    ])
    vi.mocked(usePluginsStore).mockImplementation((selector) =>
      selector({
        installed: [
          {
            id: 'mock-click',
            name: 'Mock Click',
            version: '0.0.1',
            runtime: 'host',
            capabilities: [CAPABILITIES.clickTrack],
            transports: [],
            hardwareIds: [],
            enabled: true,
            installedAt: 0,
          } satisfies PluginInstallation,
        ],
      } as never),
    )
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).not.toHaveBeenCalled()
  })

  it('keeps playing when a widget that merely displays click status unmounts, as long as the driver itself stays mounted (#25 found live, 2026-09-10: same tab-switch bug as the audio-playback path)', () => {
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })

    function Scene({ onLiveTab }: { onLiveTab: boolean }) {
      return (
        <>
          <DriverHost />
          {onLiveTab && <div>Live tab content</div>}
        </>
      )
    }

    const { rerender } = render(<Scene onLiveTab={true} />)
    expect(startClick).toHaveBeenCalledTimes(1)

    rerender(<Scene onLiveTab={false} />)

    expect(stopClick).not.toHaveBeenCalled()
  })
})

describe('page visibility (found live, 2026-09-10: a backgrounded tab still gets occasional throttled ticks, each resyncing and playing one arrhythmic click - true silence needs an explicit stop, not just a cleaner resync)', () => {
  const originalVisibilityState = Object.getOwnPropertyDescriptor(document, 'visibilityState')

  function setPageHidden(hidden: boolean) {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  afterEach(() => {
    if (originalVisibilityState) Object.defineProperty(document, 'visibilityState', originalVisibilityState)
  })

  it('stops the click engine while the tab is hidden and restarts it once visible again', () => {
    setPageHidden(false)
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalledTimes(1)

    setPageHidden(true)
    expect(stopClick).toHaveBeenCalled()

    vi.mocked(startClick).mockClear()
    setPageHidden(false)
    expect(startClick).toHaveBeenCalledTimes(1)
  })

  it('also stops on a plain window blur and restarts on focus - visibilitychange alone is not reliable enough on iOS Safari standalone/PWA mode (found live, 2026-09-10: still ticking after the visibilitychange-only version of this fix)', () => {
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    mockLogicalDevices([
      { id: CLICK_LOGICAL_DEVICE_ID, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget: DEVICE_ID },
    ])
    mockShowMode({ currentSong: song(true), elapsedMs: 0, playbackStatus: 'playing' })
    render(<DriverHost />)
    expect(startClick).toHaveBeenCalledTimes(1)

    hasFocus.mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    expect(stopClick).toHaveBeenCalled()

    vi.mocked(startClick).mockClear()
    hasFocus.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(startClick).toHaveBeenCalledTimes(1)

    hasFocus.mockRestore()
  })
})
