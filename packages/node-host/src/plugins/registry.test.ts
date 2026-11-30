import { describe, expect, it, vi } from 'vitest'
import type { IShowControlPlugin, PluginContext } from 'shared-types'
import { PluginRegistry } from './registry.js'

/** A stand-in plug-in: answers every trigger with what it got. */
function createMockMixerPlugin(): IShowControlPlugin {
  return { name: 'mock-mixer', version: '0.0.1', capabilities: ['mixer'], init: () => undefined, trigger: async (event) => ({ status: 'ok', data: { got: event.type } }), shutdown: () => undefined }
}

function testContext(): PluginContext {
  return { log: { info: vi.fn(), error: vi.fn() } }
}

describe('PluginRegistry', () => {
  it('lists a registered plugin', async () => {
    const registry = new PluginRegistry()
    await registry.register(createMockMixerPlugin(), testContext())
    expect(registry.list()).toEqual([
      { name: 'mock-mixer', version: '0.0.1', capabilities: ['mixer'] },
    ])
  })

  it('routes a trigger to the matching plugin', async () => {
    const registry = new PluginRegistry()
    await registry.register(createMockMixerPlugin(), testContext())
    const result = await registry.trigger('mock-mixer', { type: 'mixer.setLevel', payload: { channel: 1, mix: 'main', db: 0 } })
    expect(result).toEqual({ status: 'ok', data: { got: 'mixer.setLevel' } })
  })

  it('drops a plugin on unregister, calling its shutdown hook', async () => {
    const registry = new PluginRegistry()
    const shutdown = vi.fn()
    const plugin = { ...createMockMixerPlugin(), shutdown }
    await registry.register(plugin, testContext())
    await registry.unregister('mock-mixer')
    expect(shutdown).toHaveBeenCalledOnce()
    expect(registry.list()).toEqual([])
    expect(await registry.trigger('mock-mixer', { type: 'anything' })).toBeNull()
  })

  it('ignores unregistering a plugin that was never registered', async () => {
    const registry = new PluginRegistry()
    await expect(registry.unregister('nope')).resolves.toBeUndefined()
  })

  it('returns null for an unknown plugin', async () => {
    const registry = new PluginRegistry()
    const result = await registry.trigger('nope', { type: 'anything' })
    expect(result).toBeNull()
  })
})

