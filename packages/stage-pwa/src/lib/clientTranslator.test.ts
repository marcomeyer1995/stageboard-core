import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CAPABILITIES, type PluginInstallation } from 'shared-types'

const fetchClientBundle = vi.hoisted(() => vi.fn())
vi.mock('./loadClientPlugin', () => ({
  fetchClientBundle,
  isRepositoryAddon: (p: { clientSource?: string }) => p.clientSource?.startsWith('/addons/') ?? false,
}))
// #757: the sandbox itself is tested in addonSandbox/; here only which translator wins.
const sandboxTranslatorFn = vi.hoisted(() => vi.fn())
vi.mock('./addonSandbox/sandboxHost', () => ({ AddonSandbox: class {} }))
vi.mock('./addonSandbox/sandboxTranslator', () => ({ sandboxTranslator: () => sandboxTranslatorFn }))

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

const { getTranslator, hasClientTranslator, preloadDynamicTranslator, supportsLocalExecution } = await import(
  './clientTranslator'
)

const DYNAMIC_CAPABILITY = 'kemper-fx'

function plugin(overrides: Partial<PluginInstallation>): PluginInstallation {
  return {
    id: 'p1',
    name: 'Test Plugin',
    version: '0.0.1',
    runtime: 'both',
    capabilities: [CAPABILITIES.mixer],
    transports: [],
    hardwareIds: [],
    enabled: true,
    installedAt: 0,
    ...overrides,
  }
}

describe('hasClientTranslator', () => {
  it('is false with nothing installed', () => {
    expect(hasClientTranslator([], CAPABILITIES.mixer)).toBe(false)
  })

  it('is false for a capability with no Translator implementation at all, even if "installed"', () => {
    expect(hasClientTranslator([plugin({ capabilities: [CAPABILITIES.backup] })], CAPABILITIES.backup)).toBe(false)
  })

  it('is false when the matching plugin is disabled', () => {
    expect(hasClientTranslator([plugin({ enabled: false })], CAPABILITIES.mixer)).toBe(false)
  })

  it('is false when the matching plugin is server-only', () => {
    expect(hasClientTranslator([plugin({ runtime: 'host' })], CAPABILITIES.mixer)).toBe(false)
  })

  it('is true for an enabled client or both-runtime plugin providing the capability', () => {
    expect(hasClientTranslator([plugin({ runtime: 'device' })], CAPABILITIES.mixer)).toBe(true)
    expect(hasClientTranslator([plugin({ runtime: 'both' })], CAPABILITIES.mixer)).toBe(true)
  })
})

describe('supportsLocalExecution', () => {
  it('is always true for audio-playback, with nothing installed at all - native browser playback', () => {
    expect(supportsLocalExecution([], CAPABILITIES.audioPlayback)).toBe(true)
  })

  it('otherwise defers to hasClientTranslator', () => {
    expect(supportsLocalExecution([], CAPABILITIES.mixer)).toBe(false)
    expect(supportsLocalExecution([plugin({ runtime: 'device' })], CAPABILITIES.mixer)).toBe(true)
  })
})

describe('an add-on installed from its own repository replaces the built-in one (#757)', () => {
  it('loads the sandbox from the host copy and wins over the built-in MG-30', async () => {
    const mg30 = plugin({ id: 'nux-mg30', capabilities: ['mg30-control'], clientSource: '/addons/nux-mg30/0.1.0/client.js' })
    fetchClientBundle.mockResolvedValue(new Blob(['self.onmessage = () => {}']))
    const builtIn = getTranslator('mg30-control')
    expect(builtIn).not.toBeNull()
    await preloadDynamicTranslator('mg30-control', [mg30], 'https://stage.local')
    expect(fetchClientBundle).toHaveBeenCalledWith(mg30, 'https://stage.local')
    expect(getTranslator('mg30-control')).toBe(sandboxTranslatorFn)
  })

  it('an add-on with a URL of its own never replaces a built-in translator - no code is fetched', async () => {
    fetchClientBundle.mockReset()
    const kemper = plugin({ id: 'kemper-cdn', capabilities: ['kemper-control'], clientSource: 'https://cdn.example/kemper.js' })
    await preloadDynamicTranslator('kemper-control', [kemper], 'https://stage.local')
    expect(fetchClientBundle).not.toHaveBeenCalled()
  })
})

describe('preloadDynamicTranslator (#109, #757)', () => {
  beforeEach(() => {
    fetchClientBundle.mockReset()
  })
  const fromRepository = (id: string, capability: string) => plugin({ id, capabilities: [capability], clientSource: `/addons/${id}/1.0.0/client.js` })

  it('never loads code from anywhere but the host\'s checked copy of a repository add-on - an add-on with a URL of its own is ignored', async () => {
    await preloadDynamicTranslator(DYNAMIC_CAPABILITY, [plugin({ capabilities: [DYNAMIC_CAPABILITY], clientSource: 'https://cdn.example/kemper.js' })], 'https://stage.local')
    expect(fetchClientBundle).not.toHaveBeenCalled()
    expect(hasClientTranslator([plugin({ capabilities: [DYNAMIC_CAPABILITY] })], DYNAMIC_CAPABILITY)).toBe(false)
  })

  it('loads a repository add-on into the sandbox and makes the capability pass hasClientTranslator/getTranslator', async () => {
    const kemper = fromRepository('kemper', DYNAMIC_CAPABILITY)
    fetchClientBundle.mockResolvedValue(new Blob(['export default {}']))
    await preloadDynamicTranslator(DYNAMIC_CAPABILITY, [kemper], 'https://stage.local')
    expect(fetchClientBundle).toHaveBeenCalledWith(kemper, 'https://stage.local')
    expect(hasClientTranslator([kemper], DYNAMIC_CAPABILITY)).toBe(true)
    expect(getTranslator(DYNAMIC_CAPABILITY)).toBe(sandboxTranslatorFn)
    expect(hasClientTranslator([{ ...kemper, enabled: false }], DYNAMIC_CAPABILITY)).toBe(false)
  })

  it('deduplicates concurrent preload calls, and leaves hasClientTranslator false when the load fails', async () => {
    const twice = fromRepository('kemper-3', DYNAMIC_CAPABILITY + '-3')
    let resolveLoad!: (value: unknown) => void
    fetchClientBundle.mockReturnValue(new Promise((resolve) => (resolveLoad = resolve)))
    const first = preloadDynamicTranslator(DYNAMIC_CAPABILITY + '-3', [twice], 'https://stage.local')
    const second = preloadDynamicTranslator(DYNAMIC_CAPABILITY + '-3', [twice], 'https://stage.local')
    resolveLoad(new Blob(['x']))
    await Promise.all([first, second])
    expect(fetchClientBundle).toHaveBeenCalledTimes(1)

    const failing = fromRepository('kemper-4', DYNAMIC_CAPABILITY + '-4')
    fetchClientBundle.mockRejectedValue(new Error('network error'))
    await expect(preloadDynamicTranslator(DYNAMIC_CAPABILITY + '-4', [failing], 'https://stage.local')).resolves.toBeUndefined()
    expect(hasClientTranslator([failing], DYNAMIC_CAPABILITY + '-4')).toBe(false)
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
