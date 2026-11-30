import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILTIN_MANIFESTS } from './builtinAddons'
import { catalogEntry } from '../pluginCatalog'

// The tests run from packages/stage-pwa; the add-ons sit at the repository's root.
const addonsDir = resolve(process.cwd(), '../../addons')

describe('one manifest per add-on (one contract, step 1b)', () => {
  it('every folder under addons/ is a built-in add-on, and goes by its folder name', () => {
    const folders = readdirSync(addonsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    expect(BUILTIN_MANIFESTS.map((manifest) => manifest.id).sort()).toEqual(folders)
  })

  it('the catalog entry of an add-on is what its manifest says - nothing about it is written a second time', () => {
    for (const manifest of BUILTIN_MANIFESTS.filter((m) => m.capabilities.length > 0)) {
      const entry = catalogEntry(manifest.id)
      expect(entry, manifest.id).toBeDefined()
      expect(entry).toMatchObject({ name: manifest.name, version: manifest.version, runtime: manifest.runtime, capabilities: manifest.capabilities, transports: manifest.transports, hardwareIds: manifest.hardwareIds })
      if (manifest.timing) expect(entry!.timing).toEqual(manifest.timing)
      if (manifest.discoveryTrigger) expect(entry!.discoveryTrigger).toEqual(manifest.discoveryTrigger)
    }
  })
})
