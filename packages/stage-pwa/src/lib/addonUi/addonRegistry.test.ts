import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginInstallation } from 'shared-types'
import { knownAddons, loadRepositoryAddon, syncRepositoryAddons, useAddonRegistry } from './addonRegistry'
import { BUILTIN_ADDONS } from './builtinAddons'

const HOST = 'https://stage.local'
const manifest = (version: string) => ({
  id: 'my-pedal', name: 'My Pedal', version, runtime: 'device', capabilities: ['my-pedal-control'], transports: [], hardwareIds: [], midiDevice: true,
  workFile: 'work.js', files: [{ name: 'work.js', sha256: '0'.repeat(64), size: 1 }],
})
/** The host's checked copies, as the add-on route serves them. */
function hostServing(versions: string[]) {
  return vi.fn(async (url: string) => {
    for (const version of versions) {
      const base = `${HOST}/addons/my-pedal/${version}`
      if (url === `${base}/stageboard-addon.json`) return JSON.stringify(manifest(version))
      if (url === `${base}/work.js`) return `/* ${version} */`
    }
    return null
  })
}
const installation = (version: string, enabled = true): PluginInstallation => ({ id: 'my-pedal', name: 'My Pedal', version, runtime: 'device', capabilities: ['my-pedal-control'], transports: [], hardwareIds: [], enabled, installedAt: 1 })

beforeEach(() => useAddonRegistry.setState({ addons: BUILTIN_ADDONS, versions: {} }))

describe('the add-ons a device knows (one contract, #964)', () => {
  it('loads a repository add-on from the host\'s checked copy and knows it beside the built-in ones', async () => {
    const get = hostServing(['1.0.0'])
    await syncRepositoryAddons([installation('1.0.0')], HOST, get)
    const pedal = knownAddons().find((addon) => addon.id === 'my-pedal')
    expect(pedal).toMatchObject({ name: 'My Pedal', capabilities: ['my-pedal-control'], midiDevice: true, workScript: '/* 1.0.0 */' })
    expect(knownAddons().length).toBe(BUILTIN_ADDONS.length + 1)
    // Once per version: a second sync asks the host nothing.
    get.mockClear()
    await syncRepositoryAddons([installation('1.0.0')], HOST, get)
    expect(get).not.toHaveBeenCalled()
  })

  it('a new version is loaded afresh; switched off or uninstalled, it goes; without a host, only the built-in ones', async () => {
    const get = hostServing(['1.0.0', '1.1.0'])
    await syncRepositoryAddons([installation('1.0.0')], HOST, get)
    await syncRepositoryAddons([installation('1.1.0')], HOST, get)
    expect(knownAddons().find((addon) => addon.id === 'my-pedal')?.workScript).toBe('/* 1.1.0 */')
    await syncRepositoryAddons([installation('1.1.0', false)], HOST, get)
    expect(knownAddons().some((addon) => addon.id === 'my-pedal')).toBe(false)
    await syncRepositoryAddons([installation('1.1.0')], null, get)
    expect(knownAddons()).toEqual(BUILTIN_ADDONS)
  })

  it('refuses a copy whose manifest is not the installed add-on and version, or no manifest at all', async () => {
    expect(await loadRepositoryAddon('my-pedal', '2.0.0', HOST, hostServing(['1.0.0']))).toBeNull()
    const lying = vi.fn(async (url: string) => (url.endsWith('stageboard-addon.json') ? JSON.stringify({ ...manifest('1.0.0'), id: 'other' }) : ''))
    expect(await loadRepositoryAddon('my-pedal', '1.0.0', HOST, lying)).toBeNull()
  })
})
