import { describe, expect, it } from 'vitest'
import { countSignalRefs, rewriteSignalRefs } from './signalRefs.js'
import type { SongVariant } from './songVariant.js'
import type { StageSetup } from './stageMap.js'

const cue = (id: string, target: string) => ({ id, time: 1, targetLogicalDeviceId: target, type: 'preset', payload: { preset: 3 } })

describe('signal references (#740 A3a)', () => {
  it('counts cues, actions and matrix points, but not a document naming its own device', () => {
    const variant = { id: 'v', songId: 's', label: 'Standard', cues: [cue('a', 'kemper'), cue('b', 'licht'), cue('c', 'kemper')] }
    const switchDoc = { id: 'sw', behavior: { kind: 'latching', on: { kind: 'device', targetLogicalDeviceId: 'kemper', type: 'x', payload: {} }, off: { kind: 'steps', steps: [{ wait: null, action: { kind: 'device', targetLogicalDeviceId: 'kemper', type: 'y', payload: {} } }] } } }
    const setup = { id: 'standard', routing: { tab: [{ from: { kind: 'virtual', virtualPortId: 'kemper' }, to: { kind: 'port', portId: 'usb' } }] } }
    const rules = { logicalDeviceId: 'kemper', rules: [] }
    expect(countSignalRefs(variant, 'kemper')).toBe(2)
    expect(countSignalRefs(switchDoc, 'kemper')).toBe(2)
    expect(countSignalRefs(setup, 'kemper')).toBe(1)
    expect(countSignalRefs(rules, 'kemper')).toBe(0)
    expect(countSignalRefs(variant, 'nobody')).toBe(0)
  })

  it('a signal in cues is rewritten: afterwards every cue points to the new one', () => {
    const variant = { id: 'v', songId: 's', label: 'Standard', cues: [cue('a', 'kemper'), cue('b', 'licht'), cue('c', 'kemper')] } as unknown as SongVariant
    const after = rewriteSignalRefs(variant, 'kemper', 'kemper-2')
    expect(after.cues.map((c) => c.targetLogicalDeviceId)).toEqual(['kemper-2', 'licht', 'kemper-2'])
    expect(countSignalRefs(after, 'kemper')).toBe(0)
    // Everything else stays, and the input is not touched.
    expect(after.cues[0]).toEqual({ ...cue('a', 'kemper-2') })
    expect(variant.cues[0]?.targetLogicalDeviceId).toBe('kemper')
  })

  it('rewrites matrix points and keeps the pin', () => {
    const setup = { id: 'standard', name: 'Standard', routing: { tab: [{ from: { kind: 'virtual', virtualPortId: 'kemper', channel: 1 }, to: { kind: 'port', portId: 'out', pin: 2 } }] } } as unknown as StageSetup
    const after = rewriteSignalRefs(setup, 'kemper', 'licht')
    expect(after.routing).toEqual({ tab: [{ from: { kind: 'virtual', virtualPortId: 'licht', channel: 1 }, to: { kind: 'port', portId: 'out', pin: 2 } }] })
  })

  it('returns the same object when nothing references the signal, so nothing is saved', () => {
    const doc = { id: 'd', widgets: [{ config: { action: { kind: 'device', targetLogicalDeviceId: 'licht' } } }] }
    expect(rewriteSignalRefs(doc, 'kemper', 'x')).toBe(doc)
  })
})
