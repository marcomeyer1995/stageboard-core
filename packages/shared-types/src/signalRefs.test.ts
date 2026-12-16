import { describe, expect, it } from 'vitest'
import { actionWithoutSignal, behaviorWithoutSignal, countSignalRefs, crosspointsWithoutSignal, cuesWithoutSignal, rewriteSignalRefs, triggerConfigWithoutSignal } from './signalRefs.js'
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

  describe('removing the uses ("Verwendungen mit löschen")', () => {
    const dev = (target: string, type = 'x') => ({ kind: 'device', targetLogicalDeviceId: target, type, payload: {} })
    const show = { kind: 'show', op: 'next' }

    it('a device command to the signal is gone, any other action stays as it is', () => {
      expect(actionWithoutSignal(dev('k'), 'k').action).toBeNull()
      const other = dev('l')
      expect(actionWithoutSignal(other, 'k').action).toBe(other)
      expect(actionWithoutSignal(show, 'k').action).toBe(show)
    })

    it('a Folge loses only its steps to the signal, and is gone when none is left', () => {
      const folge = { kind: 'steps', steps: [{ wait: null, action: dev('k') }, { wait: { amount: 1, unit: 'bars' }, action: show }] }
      const after = actionWithoutSignal(folge, 'k')
      expect(after.action).toEqual({ kind: 'steps', steps: [{ wait: { amount: 1, unit: 'bars' }, action: show }] })
      expect(after.dropped).toBe(1)
      expect(actionWithoutSignal({ kind: 'steps', steps: [{ wait: null, action: dev('k') }] }, 'k').action).toBeNull()
    })

    it('a trigger whose press, on or off is gone is removed; a gone release becomes none', () => {
      expect(behaviorWithoutSignal({ kind: 'momentary', press: dev('k'), release: { kind: 'none' } }, 'k').behavior).toBeNull()
      expect(behaviorWithoutSignal({ kind: 'latching', on: show, off: dev('k') }, 'k').behavior).toBeNull()
      const kept = behaviorWithoutSignal({ kind: 'momentary', press: show, release: { kind: 'after', amount: 2, unit: 'bars', action: dev('k') } }, 'k')
      expect(kept.behavior).toEqual({ kind: 'momentary', press: show, release: { kind: 'none' } })
      expect(kept.dropped).toBe(1)
      const untouched = { kind: 'momentary', press: show, release: { kind: 'on-release', action: dev('l') } }
      expect(behaviorWithoutSignal(untouched, 'k').behavior).toBe(untouched)
    })

    it('a trigger pointing to a removed switch is removed, one pointing to another switch stays', () => {
      expect(behaviorWithoutSignal({ kind: 'switch', switchId: 'sw' }, 'k', new Set(['sw'])).behavior).toBeNull()
      const other = { kind: 'switch', switchId: 'other' }
      expect(behaviorWithoutSignal(other, 'k', new Set(['sw'])).behavior).toBe(other)
    })

    it('cues and matrix points naming the signal are removed, the rest keeps its order', () => {
      const cues = [cue('a', 'k'), cue('b', 'l'), cue('c', 'k')]
      expect(cuesWithoutSignal(cues, 'k').map((c) => c.id)).toEqual(['b'])
      expect(cuesWithoutSignal(cues, 'nobody')).toBe(cues)
      const port = (portId: string) => ({ kind: 'port', portId })
      const virtual = (virtualPortId: string) => ({ kind: 'virtual', virtualPortId })
      const points = [{ from: virtual('k'), to: port('a') }, { from: virtual('l'), to: port('a') }, { from: port('b'), to: virtual('k') }]
      expect(crosspointsWithoutSignal(points, 'k')).toEqual([{ from: virtual('l'), to: port('a') }])
      expect(crosspointsWithoutSignal(points, 'nobody')).toBe(points)
    })

    it('a trigger button keeps its place without an action, in both forms', () => {
      const button = { label: 'Solo', color: 'accent', action: { kind: 'latching', on: dev('k', 'on'), off: dev('k', 'off') } }
      const after = triggerConfigWithoutSignal(button, 'k')
      expect(after.cleared).toBe(true)
      expect(after.config).toEqual({ label: 'Solo', color: 'accent' })
      const earlier = { label: 'Nebel', targetLogicalDeviceId: 'k', commandType: 'trigger' }
      expect(triggerConfigWithoutSignal(earlier, 'k')).toEqual({ config: { label: 'Nebel', commandType: 'trigger' }, cleared: true, dropped: 0 })
      const other = { label: 'Licht', targetLogicalDeviceId: 'l' }
      expect(triggerConfigWithoutSignal(other, 'k')).toEqual({ config: other, cleared: false, dropped: 0 })
    })

    it('afterwards nothing references the signal', () => {
      const folge = { kind: 'steps', steps: [{ wait: null, action: dev('k') }, { wait: null, action: show }] }
      const behavior = behaviorWithoutSignal({ kind: 'momentary', press: folge, release: { kind: 'on-release', action: dev('k') } }, 'k').behavior
      expect(countSignalRefs(behavior, 'k')).toBe(0)
      expect(behavior).toEqual({ kind: 'momentary', press: { kind: 'steps', steps: [{ wait: null, action: show }] }, release: { kind: 'none' } })
    })
  })
})
