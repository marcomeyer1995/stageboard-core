import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SetlistEntry, SongVariant, TrackMeta } from 'shared-types'
import { useAudioSyncReconciler } from './useAudioSyncReconciler'
import { scheduleReconcileAudioCache } from './audioStorageManager'
import { useQueue } from './queue'
import { useRigCheckTrackKey } from './rigCheck'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useAudioPinsStore } from '../store/useAudioPinsStore'
import { useAudioSyncStore } from '../store/useAudioSyncStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

vi.mock('./audioStorageManager', () => ({ scheduleReconcileAudioCache: vi.fn() }))
vi.mock('./queue', () => ({ useQueue: vi.fn() }))
vi.mock('../store/useAudioPinsStore', () => ({ useAudioPinsStore: vi.fn() }))
vi.mock('../store/useAudioSyncStore', () => ({ useAudioSyncStore: vi.fn() }))
vi.mock('../store/useShowStateStore', () => ({ useShowStateStore: vi.fn(), drivesAutomation: (s: { isMaster?: boolean }) => s.isMaster === true }))
vi.mock('../store/useSongVariantsStore', () => ({ useSongVariantsStore: vi.fn() }))
vi.mock('../store/useWorkspaceStore', () => ({ useWorkspaceStore: vi.fn() }))
vi.mock('./rigCheck', () => ({ useRigCheckTrackKey: vi.fn(() => null) }))

function track(id: string): TrackMeta {
  return { id, kind: 'band-mix', label: 'Band', source: 'upload', parentTrackId: null, mimeType: 'audio/mpeg', addedAt: 0 }
}

function variant(id: string, songId: string, tracks: TrackMeta[]): SongVariant {
  return {
    id,
    songId,
    label: 'Original',
    isDefault: true,
    bpm: 120,
    timeSignature: '4/4',
    clickTrackEnabled: false,
    chordProContent: '',
    timecodes: [],
    tracks,
    cues: [],
    countInEnabled: false,
    countInBars: 1,
  }
}

function entry(id: string, songId: string): SetlistEntry {
  return { id, songId, variantId: null, trackId: null }
}

function mockQueue(overrides: { currentEntry?: SetlistEntry | null; currentVariant?: SongVariant | null }) {
  vi.mocked(useQueue).mockReturnValue({
    activeSetlist: null,
    orderedItems: [],
    orderedSongs: [],
    previousSong: null,
    currentSong: null,
    nextSong: null,
    previousEntry: null,
    currentEntry: overrides.currentEntry ?? null,
    nextEntry: null,
    previousVariant: null,
    currentVariant: overrides.currentVariant ?? null,
    nextVariant: null,
    isMaster: true,
  } as never)
}

function DriverHost({ workspaceId }: { workspaceId: string }) {
  useAudioSyncReconciler(workspaceId)
  return null
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useAudioSyncStore).mockImplementation((selector) => selector({ modeFor: () => 'none', stemModeFor: () => 'none' } as never))
  vi.mocked(useAudioPinsStore).mockImplementation((selector) => selector({ pinsFor: () => [] } as never))
  vi.mocked(useSongVariantsStore).mockImplementation((selector) => selector({ variants: [] } as never))
  vi.mocked(useShowStateStore).mockImplementation((selector) => selector({ state: { trackOverride: null } } as never))
  vi.mocked(useRigCheckTrackKey).mockReturnValue(null)
  useAndroidHostStore.getState().reset()
  vi.mocked(useWorkspaceStore).mockImplementation((selector) => selector({ workspaces: [{ id: 'ws-1', name: 'A', username: 'u' }] } as never))
  mockQueue({})
})

describe('useAudioSyncReconciler', () => {
  it('passes an empty always-keep set when nothing is currently active', () => {
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).toHaveBeenCalledWith('none', [], null, [], new Set(), 'none')
  })

  it("always keeps whatever song is currently active in the queue, even in 'none' mode", () => {
    mockQueue({
      currentEntry: entry('e1', 'song-a'),
      currentVariant: variant('v1', 'song-a', [track('t1')]),
    })
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).toHaveBeenCalledWith('none', [], null, [], new Set(['v1:t1']), 'none')
  })

  it('has nothing to always-keep when the current song has no track attached', () => {
    mockQueue({
      currentEntry: entry('e1', 'song-a'),
      currentVariant: variant('v1', 'song-a', []), // no tracks at all
    })
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).toHaveBeenCalledWith('none', [], null, [], new Set(), 'none')
  })

  it('keeps (and so fetches) the Rig-Check track while a run is open - before Start, in any mode (#464)', () => {
    vi.mocked(useRigCheckTrackKey).mockReturnValue('rig-check-quick:rig-check-v1')
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).toHaveBeenCalledWith('none', [], null, [], new Set(['rig-check-quick:rig-check-v1']), 'none')
  })

  it('follows the chosen mode while this device is a band host - the tracks it serves are native files, not this cache (#781)', () => {
    useAndroidHostStore.getState().set({ running: true })
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).toHaveBeenCalledWith('none', [], null, [], new Set(), 'none')
  })

  it('touches no audio of a band without a host - this device holds its only copy (#1126)', () => {
    vi.mocked(useWorkspaceStore).mockImplementation((selector) => selector({ workspaces: [{ id: 'ws-1', name: 'A' }] } as never))
    render(<DriverHost workspaceId="ws-1" />)
    expect(scheduleReconcileAudioCache).not.toHaveBeenCalled()
  })
})
