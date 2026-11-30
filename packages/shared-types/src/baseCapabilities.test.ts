import { describe, expect, it } from 'vitest'
import { AddonManifestSchema } from './addonRelease.js'
import { capabilitiesServing, MixerSetLevelSchema, MixerSetMuteSchema } from './baseCapabilities.js'

describe('base capabilities', () => {
  it('a base capability is served by itself and by every add-on that implements it - nothing else', () => {
    const addons = [
      { capabilities: ['cq18t-control'], implements: ['mixer'] },
      { capabilities: ['ui24r-control'], implements: ['mixer'] },
      { capabilities: ['kemper-control'] },
    ]
    expect(capabilitiesServing('mixer', addons)).toEqual(['mixer', 'cq18t-control', 'ui24r-control'])
    expect(capabilitiesServing('lighting', addons)).toEqual(['lighting'])
    // Only base capabilities are served by others: a device's own capability is only itself.
    expect(capabilitiesServing('cq18t-control', addons)).toEqual(['cq18t-control'])
  })

  it('the mixer vocabulary: a level on main or a monitor mix, a mute of an input or main', () => {
    expect(MixerSetLevelSchema.safeParse({ channel: 3, mix: 'main', db: -6 }).success).toBe(true)
    expect(MixerSetLevelSchema.safeParse({ channel: 3, mix: 2, db: -6 }).success).toBe(true)
    expect(MixerSetLevelSchema.safeParse({ channel: 0, mix: 2, db: -6 }).success).toBe(false)
    expect(MixerSetLevelSchema.safeParse({ channel: 3, mix: 'aux', db: -6 }).success).toBe(false)
    expect(MixerSetMuteSchema.safeParse({ channel: 'main', muted: true }).success).toBe(true)
  })

  it('a manifest may implement only base capabilities', () => {
    const manifest = { id: 'x', name: 'X', version: '1.0.0', runtime: 'device', capabilities: ['x-control'] }
    expect(AddonManifestSchema.parse({ ...manifest, implements: ['mixer'] }).implements).toEqual(['mixer'])
    expect(AddonManifestSchema.safeParse({ ...manifest, implements: ['kemper-control'] }).success).toBe(false)
  })
})
