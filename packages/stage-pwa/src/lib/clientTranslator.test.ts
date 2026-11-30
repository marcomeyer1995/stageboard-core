import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CAPABILITIES, type PluginInstallation } from 'shared-types'

// The device translators of add-ons are tested in addonWork/deviceTranslator.test.ts; here only which add-on backs a capability.
const addonDeviceTranslator = vi.hoisted(() => vi.fn((capability: string, addonId: string) => Object.assign(vi.fn(), { addonId, capability })))
const addonEventTranslator = vi.hoisted(() => vi.fn((capability: string, addonId: string) => Object.assign(vi.fn(), { addonId, capability })))
vi.mock('./addonWork/deviceTranslator', () => ({ addonDeviceTranslator, addonEventTranslator }))

// #231: click-track's own Translator dispatches to queue.ts/practiceQueue.ts by session mode -
// mocked here rather than exercised for real, same reasoning as the pouchdb-browser mock below
// (both transitively construct real PouchDB instances at import time).
const extendClickTrack = vi.hoisted(() => vi.fn())
const practiceExtendClickTrack = vi.hoisted(() => vi.fn())
vi.mock('./queue', () => ({ extendClickTrack }))
vi.mock('./practiceQueue', () => ({ practiceExtendClickTrack }))

const useAppModeStoreState = vi.hoisted(() => ({ mode: 'gig' as 'gig' | 'practice' }))
vi.mock('../store/useAppModeStore', () => ({
  useAppModeStore: { getState: () => useAppModeStoreState },
}))

// clientTranslator.ts now registers kemperTranslator.ts, which transitively imports
// workspaceDb.ts - constructs a real PouchDB at module load time, unavailable under happy-dom
// (see SystemView.test.tsx/workspaceDb.test.ts's identical mock).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { getTranslator, hasClientTranslator, supportsLocalExecution } = await import('./clientTranslator')
const { useAddonRegistry } = await import('./addonUi/addonRegistry')
const { BUILTIN_ADDONS, addonFromManifest } = await import('./addonUi/builtinAddons')

function plugin(overrides: Partial<PluginInstallation>): PluginInstallation {
  return {
    id: 'p1',
    name: 'Test Plugin',
    version: '0.0.1',
    runtime: 'both',
    // The mock mixer's own capability: its add-on (addons/mock-mixer) takes cues on this device.
    capabilities: ['mock-mixer-control'],
    transports: [],
    hardwareIds: [],
    enabled: true,
    installedAt: 0,
    ...overrides,
  }
}

describe('hasClientTranslator', () => {
  it('is false with nothing installed', () => {
    expect(hasClientTranslator([], 'mock-mixer-control')).toBe(false)
  })

  it('is false for a capability with no Translator implementation at all, even if "installed"', () => {
    expect(hasClientTranslator([plugin({ capabilities: [CAPABILITIES.backup] })], CAPABILITIES.backup)).toBe(false)
  })

  it('is false when the matching plugin is disabled', () => {
    expect(hasClientTranslator([plugin({ enabled: false })], 'mock-mixer-control')).toBe(false)
  })

  it('is false when the matching plugin is server-only', () => {
    expect(hasClientTranslator([plugin({ runtime: 'host' })], 'mock-mixer-control')).toBe(false)
  })

  it('is true for an enabled client or both-runtime plugin providing the capability', () => {
    expect(hasClientTranslator([plugin({ runtime: 'device' })], 'mock-mixer-control')).toBe(true)
    expect(hasClientTranslator([plugin({ runtime: 'both' })], 'mock-mixer-control')).toBe(true)
  })
})

describe('supportsLocalExecution', () => {
  it('is always true for audio-playback, with nothing installed at all - native browser playback', () => {
    expect(supportsLocalExecution([], CAPABILITIES.audioPlayback)).toBe(true)
  })

  it('otherwise defers to hasClientTranslator', () => {
    expect(supportsLocalExecution([], 'mock-mixer-control')).toBe(false)
    expect(supportsLocalExecution([plugin({ runtime: 'device' })], 'mock-mixer-control')).toBe(true)
  })
})

describe('a MIDI device is its add-on - a built-in one or one from a repository, the same way (one contract, #964)', () => {
  beforeEach(() => useAddonRegistry.setState({ addons: BUILTIN_ADDONS, versions: {} }))

  it('the built-in MG-30 backs its capability through its add-on', () => {
    const translator = getTranslator('mg30-control') as unknown as { addonId: string }
    expect(translator.addonId).toBe('nux-mg30')
    expect(hasClientTranslator([plugin({ id: 'nux-mg30', runtime: 'device', capabilities: ['mg30-control'] })], 'mg30-control')).toBe(true)
  })

  it('a repository add-on the device loaded backs its own capability - and nothing backs it once it is gone', () => {
    const pedal = addonFromManifest({ id: 'my-pedal', name: 'My Pedal', version: '1.0.0', runtime: 'device', capabilities: ['my-pedal-control'], transports: [], hardwareIds: [], midiDevice: true, contributes: { methods: { event: { in: { type: 'object' }, out: { type: 'object' } } } } as never }, '', 'self.onmessage = () => {}')
    expect(getTranslator('my-pedal-control')).toBeNull()
    useAddonRegistry.setState({ addons: [...BUILTIN_ADDONS, pedal], versions: { 'my-pedal': '1.0.0' } })
    expect((getTranslator('my-pedal-control') as unknown as { addonId: string }).addonId).toBe('my-pedal')
    const installed = [plugin({ id: 'my-pedal', runtime: 'device', capabilities: ['my-pedal-control'] })]
    expect(hasClientTranslator(installed, 'my-pedal-control')).toBe(true)
    expect(hasClientTranslator([{ ...installed[0]!, enabled: false }], 'my-pedal-control')).toBe(false)
    useAddonRegistry.setState({ addons: BUILTIN_ADDONS, versions: {} })
    expect(getTranslator('my-pedal-control')).toBeNull()
  })
})

describe('click-track Translator (#231)', () => {
  beforeEach(() => {
    extendClickTrack.mockReset()
    practiceExtendClickTrack.mockReset()
    useAppModeStoreState.mode = 'gig'
  })

  function fire(payload: Record<string, unknown> | undefined) {
    return getTranslator(CAPABILITIES.clickTrack)!({ type: 'click.extend', payload })
  }

  it('routes to extendClickTrack in Gig mode', async () => {
    const result = await fire({ bars: 2, active: true })
    expect(result).toEqual({ status: 'ok', data: { bars: 2 } })
    expect(extendClickTrack).toHaveBeenCalledWith(2)
    expect(practiceExtendClickTrack).not.toHaveBeenCalled()
  })

  it('routes to practiceExtendClickTrack in Practice mode', async () => {
    useAppModeStoreState.mode = 'practice'
    await fire({ bars: 1 })
    expect(practiceExtendClickTrack).toHaveBeenCalledWith(1)
    expect(extendClickTrack).not.toHaveBeenCalled()
  })

  it('ignores a momentary release (active: false) - a one-shot action, not a hold', async () => {
    const result = await fire({ bars: 2, active: false })
    expect(result).toEqual({ status: 'ok' })
    expect(extendClickTrack).not.toHaveBeenCalled()
  })

  it('rejects a non-positive/non-integer bar count', async () => {
    for (const bars of [0, -1, 1.5, undefined]) {
      const result = await fire({ bars })
      expect(result.status).toBe('error')
    }
    expect(extendClickTrack).not.toHaveBeenCalled()
  })

  it('rejects any event type other than click.extend', async () => {
    const result = await getTranslator(CAPABILITIES.clickTrack)!({ type: 'something.else' })
    expect(result.status).toBe('error')
  })
})
