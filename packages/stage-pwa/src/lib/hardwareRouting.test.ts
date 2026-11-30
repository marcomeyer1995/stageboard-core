import { describe, expect, it } from 'vitest'
import { CAPABILITIES, type LogicalDevice } from 'shared-types'
import { masterPlays, resolveBuiltInBinding, resolveExecutionEngine, resolveHardwareBinding, resolveHardwareBindingById, resolveHardwareEngine, resolveTargetDevice } from './hardwareRouting'

function kemper(overrides: Partial<LogicalDevice> & Pick<LogicalDevice, 'id' | 'name'>): LogicalDevice {
  return { capability: 'midi-input', pluginId: null, executionTarget: null, ...overrides }
}

describe('resolveHardwareBindingById', () => {
  it('is null when no Logical Device has this exact id', () => {
    expect(resolveHardwareBindingById([], 'kemper-1')).toBeNull()
  })

  it('#102: resolves each Logical Device independently, even when two share a capability', () => {
    const kemper1 = kemper({ id: 'kemper-1', name: "Marco's Kemper", executionTarget: 'tablet-1' })
    const kemper2 = kemper({ id: 'kemper-2', name: "Sarah's Kemper", executionTarget: 'tablet-2' })
    expect(resolveHardwareBindingById([kemper1, kemper2], kemper1.id)).toBe(kemper1)
    expect(resolveHardwareBindingById([kemper1, kemper2], kemper2.id)).toBe(kemper2)
  })
})

describe('resolveHardwareBinding', () => {
  it('is null when no Logical Device provides the capability', () => {
    const kemper1 = kemper({ id: 'kemper-1', name: "Marco's Kemper" })
    expect(resolveHardwareBinding([kemper1], 'mixer')).toBeNull()
  })

  it('is null when the matching Logical Device has no binding of its own yet', () => {
    const kemper1 = kemper({ id: 'kemper-1', name: "Marco's Kemper" })
    expect(resolveHardwareBinding([kemper1], 'midi-input')).toBe(kemper1)
    expect(resolveHardwareBinding([kemper1], 'midi-input')?.executionTarget).toBeNull()
  })

  it('resolves the first Logical Device providing the capability', () => {
    const kemper1 = kemper({ id: 'kemper-1', name: "Marco's Kemper", executionTarget: 'tablet-1' })
    expect(resolveHardwareBinding([kemper1], 'midi-input')).toBe(kemper1)
  })
})

describe('resolveBuiltInBinding (several tablets per output, 2026-11-04)', () => {
  const role = (id: string, executionTarget: string | null): LogicalDevice => ({ id, name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget })
  const roles = [role('c1', 'fire'), role('c2', 'redmi'), kemper({ id: 'k', name: 'Kemper', executionTarget: 'phone' })]

  it('every tablet a role names plays it; any other reads the first role', () => {
    expect(resolveBuiltInBinding(roles, CAPABILITIES.clickTrack, 'redmi')?.id).toBe('c2')
    expect(resolveBuiltInBinding(roles, CAPABILITIES.clickTrack, 'fire')?.id).toBe('c1')
    expect(resolveBuiltInBinding(roles, CAPABILITIES.clickTrack, 'phone')?.id).toBe('c1')
    for (const [device, engine] of [['fire', 'local-mine'], ['redmi', 'local-mine'], ['phone', 'local-other']] as const) {
      expect(resolveExecutionEngine('gig', resolveBuiltInBinding(roles, CAPABILITIES.clickTrack, device), device, null, true, { drivesAutomation: false })).toBe(engine)
    }
  })

  it('without a role nothing is bound - the device that runs the show plays it', () => {
    expect(resolveBuiltInBinding([], CAPABILITIES.clickTrack, 'fire')).toBeNull()
  })
})

describe('resolveTargetDevice (#149)', () => {
  const k1 = { id: 'k1', name: "Marco's Kemper", capability: 'kemper-control', pluginId: null, executionTarget: null } as LogicalDevice
  const k2 = { id: 'k2', name: 'Backup Kemper', capability: 'kemper-control', pluginId: null, executionTarget: null } as LogicalDevice
  it('takes the device an event names, not just the first with the capability', () => {
    expect(resolveTargetDevice([k1, k2], 'kemper-control', 'k2')).toBe(k2)
  })
  it('falls back to the first match only without a name', () => {
    expect(resolveTargetDevice([k1, k2], 'kemper-control')).toBe(k1)
    expect(resolveTargetDevice([k1, k2], 'mixer', 'k2')).toBeNull()
  })
  it('a named device that is not here is nobody - never the other Kemper (#408 review)', () => {
    expect(resolveTargetDevice([k1], 'kemper-control', 'k2')).toBeNull()
  })
})

describe('resolveHardwareEngine', () => {
  it('uses the plugin when nothing is bound and a plugin is reachable', () => {
    expect(resolveHardwareEngine(null, 'me', 'mock-playback', true)).toBe('plugin')
  })

  it('falls back to no engine at all with nothing bound and no plugin', () => {
    expect(resolveHardwareEngine(null, 'me', null, true)).toBe('none')
  })

  it("uses the plugin when the binding targets the host, same as nothing bound", () => {
    const device = kemper({ id: 'k', name: 'K', executionTarget: 'stage-pc' })
    expect(resolveHardwareEngine(device, 'me', 'mock-playback', true, { hostIds: ['stage-pc'], deviceIds: [] })).toBe('plugin')
  })

  it('plays locally when this device is the bound target - a plugin never wins over an explicit binding', () => {
    const device = kemper({ id: 'k', name: 'K', executionTarget: 'me' })
    expect(resolveHardwareEngine(device, 'me', 'mock-playback', true)).toBe('local-mine')
    expect(resolveHardwareEngine(device, 'me', null, true)).toBe('local-mine')
  })

  it("is not this device's job when a different device is the bound target", () => {
    const device = kemper({ id: 'k', name: 'K', executionTarget: 'someone-else' })
    expect(resolveHardwareEngine(device, 'me', 'mock-playback', true)).toBe('local-other')
    expect(resolveHardwareEngine(device, 'me', null, true)).toBe('local-other')
  })

  it('#98: a tablet binding with nothing able to execute it locally resolves to no engine at all, never a silent no-op plugin fallback', () => {
    const mine = kemper({ id: 'k', name: 'K', executionTarget: 'me' })
    const other = kemper({ id: 'k', name: 'K', executionTarget: 'someone-else' })
    expect(resolveHardwareEngine(mine, 'me', 'mock-playback', false)).toBe('none')
    expect(resolveHardwareEngine(other, 'me', 'mock-playback', false)).toBe('none')
  })
})

describe('resolveExecutionEngine', () => {
  it('plays locally in Practice mode when this device can execute the capability, regardless of any Gig-mode binding', () => {
    expect(resolveExecutionEngine('practice', null, 'me', null, true)).toBe('local-mine')
    const boundToSomeoneElse = kemper({ id: 'k', name: 'K', executionTarget: 'someone-else' })
    expect(resolveExecutionEngine('practice', boundToSomeoneElse, 'me', 'mock-playback', true)).toBe('local-mine')
  })

  it('has no engine in Practice mode when nothing can execute the capability locally at all', () => {
    expect(resolveExecutionEngine('practice', null, 'me', null, false)).toBe('none')
    const bound = kemper({ id: 'k', name: 'K', executionTarget: 'me' })
    expect(resolveExecutionEngine('practice', bound, 'me', 'mock-playback', false)).toBe('none')
  })

  it('defers to resolveHardwareEngine unchanged in Gig mode', () => {
    const device = kemper({ id: 'k', name: 'K', executionTarget: 'someone-else' })
    expect(resolveExecutionEngine('gig', device, 'me', 'mock-playback', true)).toBe(
      resolveHardwareEngine(device, 'me', 'mock-playback', true),
    )
  })
})

describe('Klick / Backing-Track without a chosen tablet (System split, 2026-10-16)', () => {
  const role = (executionTarget: string | null): LogicalDevice => ({ id: 'klick', name: 'Klick', capability: CAPABILITIES.clickTrack, pluginId: null, executionTarget })

  it('are the built-in ones', () => {
    expect(masterPlays(CAPABILITIES.clickTrack)).toBe(true)
    expect(masterPlays(CAPABILITIES.audioPlayback)).toBe(true)
    expect(masterPlays(CAPABILITIES.lighting)).toBe(false)
  })

  it('no role, a role without a tablet, or the server without a real plugin: the device running the show plays', () => {
    const world = { hostIds: ['stage-pc'], deviceIds: [] }
    for (const device of [null, role(null), role('stage-pc')]) {
      expect(resolveExecutionEngine('gig', device, 'me', null, true, { drivesAutomation: true }, world)).toBe('local-mine')
      expect(resolveExecutionEngine('gig', device, 'me', null, true, { drivesAutomation: false }, world)).toBe('local-other')
    }
  })

  it('a chosen tablet and a real server plugin still win', () => {
    expect(resolveExecutionEngine('gig', role('tablet-b'), 'me', null, true, { drivesAutomation: true })).toBe('local-other')
    expect(resolveExecutionEngine('gig', role('stage-pc'), 'me', 'server-player', true, { drivesAutomation: true }, { hostIds: ['stage-pc'], deviceIds: [] })).toBe('plugin')
  })

  it("a binding to a host's own id runs through its plug-in; a tablet that is also a host keeps its own output (#964)", () => {
    const role = (executionTarget: string): LogicalDevice => ({ id: 'l', name: 'Licht', capability: CAPABILITIES.lighting, pluginId: null, executionTarget })
    const world = { hostIds: ['stage-pc', 'tablet-1'], deviceIds: ['tablet-1', 'me'] }
    expect(resolveHardwareEngine(role('stage-pc'), 'me', 'dmx', true, world)).toBe('plugin')
    expect(resolveHardwareEngine(role('tablet-1'), 'me', 'dmx', true, world)).toBe('local-other')
    expect(resolveHardwareEngine(role('tablet-1'), 'tablet-1', 'dmx', true, world)).toBe('local-mine')
    // Without a world only the legacy word is a host, as before.
    expect(resolveHardwareEngine(role('stage-pc'), 'me', 'dmx', true)).toBe('local-other')
  })
})
