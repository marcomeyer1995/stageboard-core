import { describe, expect, it } from 'vitest'
import { loadAddonInfos, pluginIdProviding, pluginIdWorking } from '../addons/addonMethods.js'
import { createAddonPlugin } from './addonPlugin.js'
import { PLUGIN_CATALOG } from './catalog.js'
import { LOOKUP_ADDONS, LOOKUP_CATALOG } from './lookupCatalog.js'

describe('what the core knows of the add-ons comes from their manifests (#964)', () => {
  const infos = loadAddonInfos()

  it('registers a plug-in for every add-on that provides a capability, under the id of the band\'s installation', () => {
    for (const id of ['youtube-download', 'ultimate-guitar-import', 'piper-speech', 'stem-separation']) expect(Object.keys(PLUGIN_CATALOG)).toContain(id)
    expect(infos.map((i) => i.id)).toContain('ultimate-guitar-import')
  })

  it('answers look-ups for the add-ons whose manifest says so, and only Ultimate Guitar needs the band to have installed it', () => {
    expect(Object.keys(LOOKUP_CATALOG).sort()).toEqual(['metadata-lookup', 'ultimate-guitar-import'])
    expect(LOOKUP_ADDONS.filter((i) => i.lookup?.requiresInstall).map((i) => i.id)).toEqual(['ultimate-guitar-import'])
  })

  it('finds who provides a capability and who works a job type', () => {
    expect(pluginIdProviding('speech-synthesis')).toBe('piper-speech')
    expect(pluginIdProviding('nothing-like-it')).toBeNull()
    expect(pluginIdWorking('stem-separation')).toBe('stem-separation')
  })

  it('a plug-in made from a manifest tests ok when its helpers are there, and names the missing program when not', async () => {
    const base = { id: 'x', name: 'X', capabilities: ['video-download'], implements: [], legalRisk: false, lookup: null, asyncJobType: null, midiDevice: false, wsDevice: false, events: false }
    expect(await createAddonPlugin({ ...base, helpers: [] }).trigger({ type: 'test', payload: {}, logicalDeviceId: 'l' })).toEqual({ status: 'ok' })
    const before = process.env.YT_DLP_PATH
    process.env.YT_DLP_PATH = '/no/such/yt-dlp'
    try {
      const lacking = await createAddonPlugin({ ...base, helpers: ['yt-dlp'] }).trigger({ type: 'test', payload: {}, logicalDeviceId: 'l' })
      expect(lacking).toMatchObject({ status: 'error', messageCode: 'addon.toolMissing', messageParams: { tool: 'yt-dlp', addon: 'x' } })
    } finally {
      if (before === undefined) delete process.env.YT_DLP_PATH
      else process.env.YT_DLP_PATH = before
    }
    expect(await createAddonPlugin({ ...base, helpers: [] }).trigger({ type: 'other', payload: {}, logicalDeviceId: 'l' })).toMatchObject({ status: 'error', messageCode: 'plugin.unknownEvent' })
  })
})

describe('the test add-ons are add-ons like any other (architecture review point 2, step 3)', () => {
  it('the host makes their plug-ins from their manifests; a cue reaches the add-on\'s `event` and its state is published', async () => {
    const { PLUGIN_CATALOG } = await import('./catalog.js')
    const { createAddonMethods, allAddonInfos } = await import('../addons/addonMethods.js')
    const { createAddonPlugin } = await import('./addonPlugin.js')
    expect(Object.keys(PLUGIN_CATALOG)).toEqual(expect.arrayContaining(['mock-mixer', 'mock-lighting']))
    const methods = createAddonMethods()
    const states: unknown[] = []
    methods.onState((addonId, body) => void states.push({ addonId, body }))
    const info = allAddonInfos().find((i) => i.id === 'mock-mixer')!
    expect(info).toMatchObject({ capabilities: ['mock-mixer-control'], implements: ['mixer'], events: true, midiDevice: false })
    const plugin = createAddonPlugin(info, { methods })
    expect(await plugin.trigger({ type: 'mixer.setLevel', payload: { channel: 2, mix: 'main', db: -3 }, logicalDeviceId: 'mixer-1' })).toEqual({ status: 'ok', data: { channel: 2, mix: 'main', db: -3 } })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(states).toEqual([{ addonId: 'mock-mixer', body: { device: 'mixer-1', key: 'level.2.main', value: -3 } }])
  })
})
