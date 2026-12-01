import { describe, expect, it, vi } from 'vitest'

const docs = vi.hoisted(() => [] as Record<string, unknown>[])
const putPlugin = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../lib/pluginsDb', () => ({
  getAllPlugins: async () => docs,
  pluginsChanges: () => ({ on: () => undefined, cancel: () => undefined }),
  putPlugin,
  removePlugin: vi.fn(),
  switchPluginsWorkspace: () => undefined,
}))
vi.mock('../lib/pluginHealthStream', () => ({ subscribeToPluginHealth: () => () => undefined }))
// No host: a repository add-on is not fetched here.
vi.mock('../lib/hostUrl', () => ({ getHostUrl: () => undefined }))

const { usePluginsStore } = await import('./usePluginsStore')

describe('an installation of a built-in add-on follows its manifest (2026-12-01)', () => {
  it('the band\'s document adds only on/off, when and its settings - a stale copy of the manifest is not read', async () => {
    docs.length = 0
    // Written when the mock mixer still had capability `mixer`, version 0.0.1.
    docs.push({ _id: 'plugins:mock-mixer', id: 'mock-mixer', name: 'Mock Mixer', version: '0.0.1', runtime: 'both', capabilities: ['mixer'], transports: [], hardwareIds: [], enabled: false, installedAt: 7, settings: { a: 1 } })
    // From a repository: what its document says.
    docs.push({ _id: 'plugins:my-pedal', id: 'my-pedal', name: 'My Pedal', version: '2.1.0', runtime: 'device', capabilities: ['my-pedal-control'], enabled: true, installedAt: 9, permissions: ['midi-out:*'] })
    await usePluginsStore.getState().init('band')
    const mock = usePluginsStore.getState().installed.find((p) => p.id === 'mock-mixer')!
    expect(mock).toMatchObject({ version: '1.0.0', capabilities: ['mock-mixer-control'], enabled: false, installedAt: 7, settings: { a: 1 } })
    const pedal = usePluginsStore.getState().installed.find((p) => p.id === 'my-pedal')!
    expect(pedal).toMatchObject({ version: '2.1.0', capabilities: ['my-pedal-control'], transports: [], hardwareIds: [], permissions: ['midi-out:*'] })
    // Switching it on writes the current manifest with it - the document heals itself.
    await usePluginsStore.getState().setEnabled('mock-mixer', true)
    expect(putPlugin).toHaveBeenCalledWith(expect.objectContaining({ id: 'mock-mixer', version: '1.0.0', capabilities: ['mock-mixer-control'], enabled: true }))
  })
})
