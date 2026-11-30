import { describe, expect, it } from 'vitest'
import { CAPABILITIES } from 'shared-types'
import { PLATFORM_FEATURES, isPlatformFeature } from './platformFeatures'
import { PLUGIN_CATALOG } from './pluginCatalog'

describe("StageBoard's own features (Marco, 2026-11-30)", () => {
  it('are always there as providers of their capabilities - and none of them is an add-on of the catalog', () => {
    const provided = PLATFORM_FEATURES.flatMap((feature) => feature.capabilities)
    for (const capability of [CAPABILITIES.midiInput, CAPABILITIES.audioAnalysis, CAPABILITIES.midiClock, CAPABILITIES.midiController, 'osc-input', CAPABILITIES.sectionAnnouncements]) {
      expect(provided).toContain(capability)
    }
    expect(PLATFORM_FEATURES.every((feature) => feature.enabled)).toBe(true)
    expect(PLUGIN_CATALOG.some((entry) => isPlatformFeature(entry.id))).toBe(false)
  })

  it('the catalog holds no stand-ins that play nothing any more', () => {
    expect(PLUGIN_CATALOG.map((entry) => entry.id)).not.toEqual(expect.arrayContaining(['mock-backup']))
    expect(PLUGIN_CATALOG.some((entry) => ['mock-backup', 'mock-click', 'mock-playback'].includes(entry.id))).toBe(false)
  })
})
