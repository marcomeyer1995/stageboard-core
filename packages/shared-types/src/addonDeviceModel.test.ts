import { describe, expect, it } from 'vitest'
import { AddonManifestSchema } from './addonRelease.js'
import { DeviceModelSchema } from './addonDeviceModel.js'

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
