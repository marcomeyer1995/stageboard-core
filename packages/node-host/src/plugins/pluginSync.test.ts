import { describe, expect, it } from 'vitest'
import type { PluginInstallation } from 'shared-types'
import { readInstallations, reconcile, splitByApiVersion } from './pluginSync.js'

const CATALOG = ['mock-mixer', 'mock-lighting']

function installation(overrides: Partial<PluginInstallation> = {}): PluginInstallation {
  return {
    id: 'mock-mixer',
    name: 'Mock Mixer',
    version: '0.0.1',
    runtime: 'host',
    capabilities: ['mixer'],
    transports: [],
    hardwareIds: [],
    enabled: true,
    installedAt: 0,
    ...overrides,
  }
}

describe('reconcile', () => {
  it('starts an installed plugin that is not running yet', () => {
    expect(reconcile([installation()], [], CATALOG)).toEqual({
      toRegister: ['mock-mixer'],
      toUnregister: [],
      unavailable: [],
    })
  })

  it('leaves an already running plugin alone', () => {
    const result = reconcile([installation()], ['mock-mixer'], CATALOG)
    expect(result.toRegister).toEqual([])
    expect(result.toUnregister).toEqual([])
  })

  it('stops a plugin that was disabled in the PWA', () => {
    const result = reconcile([installation({ enabled: false })], ['mock-mixer'], CATALOG)
    expect(result.toUnregister).toEqual(['mock-mixer'])
  })

  it('stops a plugin whose installation was deleted', () => {
    expect(reconcile([], ['mock-mixer'], CATALOG).toUnregister).toEqual(['mock-mixer'])
  })

  it('ignores client-side plugins - they run on the tablet, not here', () => {
    const webmidi = installation({ id: 'generic-webmidi', runtime: 'device' })
    const result = reconcile([webmidi], [], CATALOG)
    expect(result.toRegister).toEqual([])
    expect(result.unavailable).toEqual([])
  })

  it('starts a device plugin it has the add-on for - a MIDI device plugged into this host gets its cues here (#964)', () => {
    const kemper = installation({ id: 'kemper-profiler', runtime: 'device' })
    const result = reconcile([kemper], [], [...CATALOG, 'kemper-profiler'])
    expect(result.toRegister).toEqual(['kemper-profiler'])
    expect(result.unavailable).toEqual([])
  })

  it('reports an installed plugin this server build cannot construct', () => {
    const result = reconcile([installation({ id: 'fancy-mixer' })], [], CATALOG)
    expect(result.toRegister).toEqual([])
    expect(result.unavailable).toEqual(['fancy-mixer'])
  })
})

describe('readInstallations', () => {
  it('keeps valid documents and drops malformed ones', () => {
    const docs = [installation(), { _id: 'junk', name: 'no id or version' }, null]
    expect(readInstallations(docs).map((plugin) => plugin.id)).toEqual(['mock-mixer'])
  })
})

describe('splitByApiVersion (#756)', () => {
  it('keeps manifests of our interface version or without one, sets the others aside', () => {
    const ours = installation({ id: 'ours', apiVersion: 1 })
    const older = installation({ id: 'older' })
    const foreign = installation({ id: 'foreign', apiVersion: 99 })
    expect(splitByApiVersion([ours, older, foreign])).toEqual({ fits: [ours, older], mismatched: [foreign] })
  })
})
