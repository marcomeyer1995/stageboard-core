import { describe, expect, it } from 'vitest'
import { API_VERSION_MISMATCH_CODE, HEALTH_TIMEOUT_MS, type PluginHealth, type PluginInstallation } from 'shared-types'
import { capabilityStatusFor, healthStateOf, pluginProviding, resolveCapabilities, resolveCapabilityDetails } from './capabilities'

const NOW = 1_000_000

function plugin(overrides: Partial<PluginInstallation> = {}): PluginInstallation {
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

function health(lastSeenAt: number, status: 'online' | 'offline' | 'error' = 'online', message?: string): PluginHealth {
  return { plugins: { 'mock-mixer': { status, lastSeenAt, ...(message ? { message } : {}) } } }
}

describe('resolveCapabilities', () => {
  it('reports a capability with a fresh heartbeat as available', () => {
    const statuses = resolveCapabilities([plugin()], health(NOW), {}, NOW)
    expect(statuses.get('mixer')).toBe('available')
  })

  it('degrades a capability whose heartbeat went stale', () => {
    const statuses = resolveCapabilities(
      [plugin()],
      health(NOW - HEALTH_TIMEOUT_MS - 1),
      {},
      NOW,
    )
    expect(statuses.get('mixer')).toBe('degraded')
  })

  it('degrades a capability with no heartbeat at all (server never started)', () => {
    const statuses = resolveCapabilities([plugin()], { plugins: {} }, {}, NOW)
    expect(statuses.get('mixer')).toBe('degraded')
  })

  it('degrades a plugin that reports an error', () => {
    const statuses = resolveCapabilities([plugin()], health(NOW, 'error'), {}, NOW)
    expect(statuses.get('mixer')).toBe('degraded')
  })

  it('leaves a disabled plugin out entirely, so its widgets count as missing', () => {
    const statuses = resolveCapabilities([plugin({ enabled: false })], health(NOW), {}, NOW)
    expect(statuses.has('mixer')).toBe(false)
    expect(capabilityStatusFor(['mixer'], statuses)).toBe('missing')
  })

  it('judges client-side plugins by the local probe, not the server heartbeat', () => {
    const webmidi = plugin({
      id: 'generic-webmidi',
      runtime: 'device',
      capabilities: ['midi-input'],
    })
    expect(
      resolveCapabilities([webmidi], { plugins: {} }, { 'midi-input': true }, NOW).get('midi-input'),
    ).toBe('available')
    expect(
      resolveCapabilities([webmidi], { plugins: {} }, { 'midi-input': false }, NOW).get('midi-input'),
    ).toBe('degraded')
  })

  it('takes the best of two plugins providing the same capability', () => {
    const dead = plugin({ id: 'other-mixer' })
    const statuses = resolveCapabilities([dead, plugin()], health(NOW), {}, NOW)
    expect(statuses.get('mixer')).toBe('available')
  })
})

describe('capabilityStatusFor', () => {
  const statuses = resolveCapabilities(
    [plugin(), plugin({ id: 'lights', capabilities: ['lighting'] })],
    health(NOW),
    {},
    NOW,
  )

  it('treats a widget with no requirements as always available', () => {
    expect(capabilityStatusFor([], statuses)).toBe('available')
  })

  it('reports the weakest requirement', () => {
    // 'lights' has no heartbeat entry -> degraded, and that wins over the healthy mixer.
    expect(capabilityStatusFor(['mixer', 'lighting'], statuses)).toBe('degraded')
  })

  it('reports missing when a requirement is provided by nobody', () => {
    expect(capabilityStatusFor(['mixer', 'audio-playback'], statuses)).toBe('missing')
  })
})

describe('pluginProviding', () => {
  it('finds the installed plugin offering a capability', () => {
    expect(pluginProviding([plugin({ id: 'mock-playback', capabilities: ['audio-playback'] })], 'audio-playback')).toBe(
      'mock-playback',
    )
  })

  it('ignores a disabled plugin', () => {
    expect(
      pluginProviding(
        [plugin({ id: 'mock-playback', capabilities: ['audio-playback'], enabled: false })],
        'audio-playback',
      ),
    ).toBeNull()
  })

  it('returns null when nobody provides the capability', () => {
    expect(pluginProviding([plugin()], 'audio-playback')).toBeNull()
  })
})

describe('a base capability an add-on implements (manifest `implements`)', () => {
  it('a desk whose add-on implements `mixer` offers `mixer` - a widget needing it is shown; one that does not, does not', () => {
    const cq18t = plugin({ id: 'cq18t-mixer', runtime: 'device', capabilities: ['cq18t-control'] })
    const kemper = plugin({ id: 'kemper-profiler', runtime: 'device', capabilities: ['kemper-control'] })
    const implementsOf = (id: string) => (id === 'cq18t-mixer' ? ['mixer'] : [])
    const statuses = resolveCapabilities([cq18t, kemper], { plugins: {} }, {}, NOW, implementsOf)
    expect(statuses.get('mixer')).toBe('available')
    expect(statuses.has('lighting')).toBe(false)
    expect(resolveCapabilities([{ ...cq18t, enabled: false }], { plugins: {} }, {}, NOW, implementsOf).has('mixer')).toBe(false)
  })
})

describe('resolveCapabilityDetails - the reason per capability and its System status state (#1148)', () => {
  const STALE = NOW - HEALTH_TIMEOUT_MS - 1
  const webmidi = plugin({ id: 'generic-webmidi', name: 'WebMIDI', runtime: 'device', capabilities: ['midi-input'] })
  const cases: { name: string; installed: PluginInstallation[]; health: PluginHealth; probes?: Record<string, boolean>; capability: string; reason: string; state: string }[] = [
    { name: 'a fresh online heartbeat', installed: [plugin()], health: health(NOW), capability: 'mixer', reason: 'online', state: 'online' },
    { name: 'no heartbeat at all', installed: [plugin()], health: { plugins: {} }, capability: 'mixer', reason: 'no-heartbeat', state: 'not-connected' },
    { name: 'a stale heartbeat', installed: [plugin()], health: health(STALE), capability: 'mixer', reason: 'heartbeat-stale', state: 'not-connected' },
    { name: 'a stale heartbeat that once reported an error - stale says nothing about now', installed: [plugin()], health: health(STALE, 'error'), capability: 'mixer', reason: 'heartbeat-stale', state: 'not-connected' },
    { name: 'the add-on reporting offline', installed: [plugin()], health: health(NOW, 'offline'), capability: 'mixer', reason: 'reported-offline', state: 'not-connected' },
    { name: 'the add-on reporting an error', installed: [plugin()], health: health(NOW, 'error'), capability: 'mixer', reason: 'reported-error', state: 'error' },
    { name: 'an add-on API version mismatch', installed: [plugin()], health: health(NOW, 'error', API_VERSION_MISMATCH_CODE), capability: 'mixer', reason: 'api-version', state: 'error' },
    { name: 'a device add-on that finds its device', installed: [webmidi], health: { plugins: {} }, probes: { 'midi-input': true }, capability: 'midi-input', reason: 'online', state: 'online' },
    { name: 'a device add-on with nothing plugged in', installed: [webmidi], health: { plugins: {} }, probes: { 'midi-input': false }, capability: 'midi-input', reason: 'device-not-found', state: 'not-connected' },
  ]

  for (const c of cases) {
    it(c.name, () => {
      const detail = resolveCapabilityDetails(c.installed, c.health, c.probes ?? {}, NOW).get(c.capability)
      expect(detail?.reason).toBe(c.reason)
      expect(healthStateOf(detail!.reason)).toBe(c.state)
      // Widgets keep the two states they had: available, or degraded for every other reason.
      expect(detail?.status).toBe(c.reason === 'online' ? 'available' : 'degraded')
      expect(detail?.pluginName).toBe(c.installed[0]!.name)
    })
  }

  it('names the add-on that answers when two provide the same capability', () => {
    const detail = resolveCapabilityDetails([plugin({ id: 'other-mixer', name: 'Other' }), plugin()], health(NOW), {}, NOW).get('mixer')
    expect(detail).toMatchObject({ reason: 'online', pluginId: 'mock-mixer', pluginName: 'Mock Mixer' })
  })

  it('keeps the first add-on\'s reason when none answers', () => {
    const detail = resolveCapabilityDetails([plugin(), plugin({ id: 'other-mixer', name: 'Other' })], health(NOW, 'error'), {}, NOW).get('mixer')
    expect(detail).toMatchObject({ reason: 'reported-error', pluginId: 'mock-mixer' })
  })

  it('a base capability of a host add-on carries the add-on\'s reason', () => {
    const detail = resolveCapabilityDetails([plugin({ capabilities: ['mock-mixer-control'] })], health(STALE), {}, NOW, () => ['mixer']).get('mixer')
    expect(detail).toMatchObject({ reason: 'heartbeat-stale', status: 'degraded' })
  })
})
