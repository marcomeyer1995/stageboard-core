import { describe, expect, it } from 'vitest'
import { AddonManifestSchema } from './addonRelease.js'
import { DeviceModelSchema, deviceModelProblems, deviceModelSignal, equipmentModelOfAddon, signalToCreate } from './addonDeviceModel.js'
import { PluginInstallationSchema } from './pluginInstallation.js'
import { equipmentFrom } from './stageMap.js'

const base = { id: 'kemper', name: 'Kemper', version: '1.0.0', runtime: 'device', capabilities: ['midi-output'] }
const usb = { id: 'usb', name: 'USB', connector: 'usb-b', signals: ['usb-audio', 'midi'], direction: 'both' }
const out = { id: 'main', name: 'Main out', connector: 'jack-6.3', signals: ['audio'], direction: 'out', pins: 2 }
const din = { id: 'midi-in', name: 'MIDI In', connector: 'din5', signals: ['midi'], direction: 'in' }
const model = { kind: 'amp-modeller', sounds: true, ports: [usb, out, din], signal: { name: 'Kemper' } }

describe('device model in the manifest (#1173)', () => {
  it('an add-on without a model is unchanged', () => {
    const parsed = AddonManifestSchema.parse(base)
    expect(parsed.model).toBeUndefined()
  })

  it('reads ports, whether it sounds and its signal', () => {
    const parsed = AddonManifestSchema.parse({ ...base, model })
    expect(parsed.model?.sounds).toBe(true)
    expect(parsed.model?.ports.map((p) => p.id)).toEqual(['usb', 'main', 'midi-in'])
    expect(parsed.model?.routing).toBeNull()
    expect(parsed.model?.signal?.name).toBe('Kemper')
  })

  it('does not sound unless it says so', () => {
    expect(DeviceModelSchema.parse({ ...model, sounds: undefined }).sounds).toBe(false)
  })

  it('takes a free routing with a default and a fixed one', () => {
    const crosspoint = { from: { kind: 'port', portId: 'midi-in' }, to: { kind: 'port', portId: 'main' } }
    expect(DeviceModelSchema.safeParse({ ...model, routing: { mode: 'free', default: [crosspoint] } }).success).toBe(true)
    expect(DeviceModelSchema.safeParse({ ...model, routing: { mode: 'free', default: [] } }).success).toBe(true)
    expect(DeviceModelSchema.safeParse({ ...model, routing: { mode: 'fixed', default: [crosspoint] } }).success).toBe(true)
  })

  it('refuses a fixed routing without a default', () => {
    expect(DeviceModelSchema.safeParse({ ...model, routing: { mode: 'fixed', default: [] } }).success).toBe(false)
  })

  it('refuses a routing that names a port the model does not have', () => {
    const crosspoint = { from: { kind: 'port', portId: 'nope' }, to: { kind: 'port', portId: 'main' } }
    expect(DeviceModelSchema.safeParse({ ...model, routing: { mode: 'free', default: [crosspoint] } }).success).toBe(false)
  })

  it('refuses no ports, a port twice and an unknown kind, signal or direction', () => {
    expect(DeviceModelSchema.safeParse({ ...model, ports: [] }).success).toBe(false)
    expect(DeviceModelSchema.safeParse({ ...model, ports: [usb, usb] }).success).toBe(false)
    expect(DeviceModelSchema.safeParse({ ...model, kind: 'toaster' }).success).toBe(false)
    expect(DeviceModelSchema.safeParse({ ...model, ports: [{ ...usb, signals: ['smoke'] }] }).success).toBe(false)
    expect(DeviceModelSchema.safeParse({ ...model, ports: [{ ...usb, direction: 'sideways' }] }).success).toBe(false)
  })

  it('a malformed model fails the whole manifest', () => {
    expect(AddonManifestSchema.safeParse({ ...base, model: { ...model, ports: [] } }).success).toBe(false)
  })
})

describe('device model on the map (#1174)', () => {
  const addon = AddonManifestSchema.parse({ ...base, model })

  it('an installation keeps the model, so the map can read it from the band\'s documents', () => {
    const installation = PluginInstallationSchema.parse({ ...addon, enabled: true, installedAt: 1 })
    expect(installation.model?.ports).toHaveLength(3)
  })

  it('the add-on becomes a plugin model of the map and its equipment gets every port', () => {
    const map = equipmentModelOfAddon(addon)!
    expect(map).toMatchObject({ id: 'kemper', name: 'Kemper', source: 'plugin', pluginId: 'kemper', sounds: true, kind: 'amp-modeller' })
    const equipment = equipmentFrom(map, 'e1', 'Marcos Kemper')
    expect(equipment.ports.map((p) => p.id)).toEqual(['usb', 'main', 'midi-in'])
    expect(equipment.routing).toBeNull()
  })

  it('an add-on without a model brings none', () => {
    expect(equipmentModelOfAddon(AddonManifestSchema.parse(base))).toBeNull()
  })

  it('creates a signal of its own for every box, numbered when the name is taken (two Kemper = two signals)', () => {
    const first = signalToCreate(addon, [], 'd1')
    expect(first).toEqual({ id: 'd1', name: 'Kemper', capability: 'midi-output', pluginId: 'kemper', executionTarget: null })
    const second = signalToCreate(addon, [first!], 'd2')
    expect(second).toMatchObject({ id: 'd2', name: 'Kemper 2', pluginId: 'kemper' })
    expect(signalToCreate(addon, [first!, second!], 'd3')).toMatchObject({ name: 'Kemper 3' })
    // A freed number is used again.
    expect(signalToCreate(addon, [first!, { ...second!, name: 'Kemper 3' }], 'd4')).toMatchObject({ name: 'Kemper 2' })
    expect(signalToCreate(AddonManifestSchema.parse(base), [], 'd3')).toBeNull()
  })

  it('the signal\'s capability must be one of the add-on\'s: otherwise none is made and the problem is named', () => {
    const wrong = AddonManifestSchema.parse({ ...base, model: { ...model, signal: { name: 'Kemper', capability: 'mixer-control' } } })
    expect(deviceModelSignal(wrong)).toBeNull()
    expect(signalToCreate(wrong, [], 'd')).toBeNull()
    expect(deviceModelProblems(wrong)).toEqual([expect.stringContaining('mixer-control')])
    expect(deviceModelProblems(addon)).toEqual([])
  })

  it('names the signal after the model, else the add-on; the capability is the add-on\'s first', () => {
    const plain = AddonManifestSchema.parse({ ...base, model: { ...model, name: 'Kemper Player', signal: undefined } })
    expect(deviceModelSignal(plain)).toEqual({ name: 'Kemper Player', capability: 'midi-output' })
  })
})
