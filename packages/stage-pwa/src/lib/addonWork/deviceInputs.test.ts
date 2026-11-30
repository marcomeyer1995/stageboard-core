import { beforeEach, describe, expect, it, vi } from 'vitest'

// The stores this module reads construct a PouchDB at module load - unavailable under happy-dom.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { listeningAddonOf, publishAddonState } = await import('./deviceInputs')
const { BUILTIN_ADDONS } = await import('../addonUi/builtinAddons')
const { useDeviceStateStore } = await import('../../store/useDeviceStateStore')
const { useHostUrlStore } = await import('../../store/useHostUrlStore')
const { useWorkspaceStore } = await import('../../store/useWorkspaceStore')

const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))

beforeEach(() => {
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  useDeviceStateStore.setState({ values: {} })
  useHostUrlStore.setState({ url: 'https://host.test' })
  useWorkspaceStore.setState({ activeWorkspaceId: 'band', workspaces: [{ id: 'band', name: 'Band', username: 'u', password: 'p' } as never] })
})

describe('a desk plugged into this device publishes its state (docs/36 §5a)', () => {
  it('a value of a field the add-on has - here a `mixer` field the CQ-18T implements - is shown here at once and sent to the host', () => {
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'level.4.2', value: -6 })).toBe(true)
    expect(useDeviceStateStore.getState().values).toEqual({ desk: { 'level.4.2': -6 } })
    expect(fetchMock).toHaveBeenCalledWith('https://host.test/workspaces/band/device-state', expect.objectContaining({ method: 'POST', body: JSON.stringify({ addonId: 'cq18t-mixer', device: 'desk', key: 'level.4.2', value: -6 }) }))
    // The same value again: nothing new for the band.
    publishAddonState('cq18t-mixer', { device: 'desk', key: 'level.4.2', value: -6 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refuses what no field of that add-on allows - and an add-on this device does not know', () => {
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'scene', value: 'a' })).toBe(false)
    expect(publishAddonState('cq18t-mixer', { device: 'desk', key: 'mute.3', value: 'yes' })).toBe(false)
    expect(publishAddonState('kemper-profiler', { device: 'amp', key: 'level.1.main', value: 0 })).toBe(false)
    expect(publishAddonState('nope', { device: 'x', key: 'k', value: 1 })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useDeviceStateStore.getState().values).toEqual({})
  })

  it('only an add-on that listens (`midiIn`) gets a device\'s input', () => {
    expect(listeningAddonOf({ capability: 'cq18t-control' }, BUILTIN_ADDONS)?.id).toBe('cq18t-mixer')
    expect(listeningAddonOf({ capability: 'kemper-control' }, BUILTIN_ADDONS)).toBeNull()
  })
})
