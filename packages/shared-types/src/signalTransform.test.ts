import { describe, expect, it } from 'vitest'
import { cuesWithoutSignal, behaviorWithoutSignal, countSignalRefs, triggerConfigWithoutSignal } from './signalRefs.js'
import { mapPayload, payloadKey, rewriteSignalCommands, signalCommandUses, type CommandMapping } from './signalTransform.js'

const cue = (id: string, target: string, type: string, payload: Record<string, unknown>) => ({ id, time: 1, targetLogicalDeviceId: target, type, payload })
const variant = {
  id: 'v',
  cues: [cue('a', 'k', 'kemper.selectRig', { performance: 2, slot: 1 }), cue('b', 'k', 'kemper.stomp', { stomp: 'A', off: true }), cue('c', 'l', 'mixer.mute', {}), cue('d', 'k', 'kemper.selectRig', { performance: 4, slot: 3 })],
}
const button = { label: 'Solo', action: { kind: 'momentary', press: { kind: 'device', targetLogicalDeviceId: 'k', type: 'kemper.stomp', payload: { stomp: 'B', off: false } }, release: { kind: 'none' } } }
const earlier = { label: 'Rig', targetLogicalDeviceId: 'k', commandType: 'kemper.selectRig', commandPayloadJson: '{"performance":7}' }

describe('moving a signal to another add-on (#740 A3a, transformation)', () => {
  it('finds every command aimed at the signal by type, with its payloads, in all forms', () => {
    const uses = signalCommandUses([variant, button, earlier], 'k')
    expect([...uses.keys()]).toEqual(['kemper.selectRig', 'kemper.stomp'])
    expect(uses.get('kemper.selectRig')).toEqual([{ performance: 2, slot: 1 }, { performance: 4, slot: 3 }, { performance: 7 }])
    expect(uses.get('kemper.stomp')).toHaveLength(2)
  })

  it('maps a payload field by field: from an old field, or one value for all', () => {
    expect(mapPayload({ performance: 2, slot: 1 }, { program: { from: 'performance' }, bank: { value: 0 } })).toEqual({ program: 2, bank: 0 })
    expect(mapPayload({}, { program: { from: 'performance' } })).toEqual({})
  })

  it('one old value fills several new fields: per-payload values, equal payloads share a key', () => {
    expect(payloadKey({ b: 1, a: 2 })).toBe(payloadKey({ a: 2, b: 1 }))
    const byPayload = { [payloadKey({ program: 3 })]: { rig: 20, scene: 0 }, [payloadKey({ program: 4 })]: { rig: 21, scene: 1 } }
    expect(mapPayload({ program: 3 }, {}, byPayload)).toEqual({ rig: 20, scene: 0 })
    const after = rewriteSignalCommands(variant, 'k', 'kp', new Map([['kemper.selectRig', { type: 'x.rig', fields: {}, byPayload: { [payloadKey({ performance: 2, slot: 1 })]: { rig: 9, scene: 2 } } }]]))
    expect(after.cues[0]).toEqual(cue('a', 'kp', 'x.rig', { rig: 9, scene: 2 }))
    expect(after.cues[3]).toEqual(cue('d', 'kp', 'x.rig', {}))
  })

  it('rewrites the commands to the new device, type and payload; other devices stay untouched', () => {
    const mappings = new Map<string, CommandMapping>([['kemper.selectRig', { type: 'mg30.selectPatch', fields: { program: { from: 'performance' } } }]])
    const after = rewriteSignalCommands(variant, 'k', 'mg', mappings)
    expect(after.cues[0]).toEqual(cue('a', 'mg', 'mg30.selectPatch', { program: 2 }))
    // Not mapped: only re-aimed (the dialog removes or maps every type before).
    expect(after.cues[1]).toEqual(cue('b', 'mg', 'kemper.stomp', { stomp: 'A', off: true }))
    expect(after.cues[2]).toBe(variant.cues[2])
    expect(countSignalRefs(after, 'k')).toBe(0)
    expect(rewriteSignalCommands(earlier, 'k', 'mg', mappings)).toEqual({ label: 'Rig', targetLogicalDeviceId: 'mg', commandType: 'mg30.selectPatch', commandPayloadJson: '{"program":7}' })
  })

  it('"Löschen" for one command type removes only those uses, with the usual rules', () => {
    const stompGoes = (type: string) => type === 'kemper.stomp'
    expect(cuesWithoutSignal(variant.cues, 'k', stompGoes).map((c) => c.id)).toEqual(['a', 'c', 'd'])
    expect(behaviorWithoutSignal(button.action, 'k', new Set(), stompGoes).behavior).toBeNull()
    expect(triggerConfigWithoutSignal(earlier, 'k', new Set(), stompGoes).config).toBe(earlier)
    expect(triggerConfigWithoutSignal(earlier, 'k', new Set(), (type) => type === 'kemper.selectRig').cleared).toBe(true)
  })

  it('returns the same object when nothing uses the signal', () => {
    expect(rewriteSignalCommands(variant, 'nobody', 'x', new Map())).toBe(variant)
  })
})
