import { describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const { choiceMapping, fieldFits, fittingSources, initialChoice, mapTo } = await import('./signalTransform')
import type { DeviceCommand } from './deviceCommands'

const command = (type: string, fields: DeviceCommand['fields']): DeviceCommand => ({ type, label: type, fields, describe: () => '' })
const selectRig = command('kemper.selectRig', [
  { key: 'performance', label: 'Performance', kind: 'choice', options: [0, 1, 2, 3].map((v) => ({ value: v, label: String(v + 1) })) },
  { key: 'slot', label: 'Slot', kind: 'int', min: 1, max: 5 },
])
const selectPatch = command('mg30.selectPatch', [{ key: 'program', label: 'Patch', kind: 'choice', options: [0, 1, 2].map((v) => ({ value: v, label: `0${v + 1}A` })) }])
const memory = command('rc500.selectMemory', [{ key: 'memory', label: 'Memory', kind: 'int', min: 1, max: 99 }])
const mute = command('mixer.mute', [{ key: 'channel', label: 'Kanal', kind: 'int', min: 1, max: 18 }, { key: 'on', label: 'Stumm', kind: 'bool' }])
const row = (cmd: DeviceCommand, payloads: Record<string, unknown>[]) => ({ type: cmd.type, command: cmd, payloads })

describe('the transformation table (#740 A3a)', () => {
  it('a value fits a field only within its range or choices', () => {
    expect(fieldFits(memory.fields[0]!, 12)).toBe(true)
    expect(fieldFits(memory.fields[0]!, 0)).toBe(false)
    expect(fieldFits(memory.fields[0]!, '12')).toBe(false)
    expect(fieldFits(selectPatch.fields[0]!, 2)).toBe(true)
    expect(fieldFits(selectPatch.fields[0]!, 3)).toBe(false)
    expect(fieldFits({ key: 'args', label: 'Werte', kind: 'text', optional: true }, undefined)).toBe(true)
  })

  it('offers an old field as source only when every use fits the new field', () => {
    const rigs = row(selectRig, [{ performance: 1, slot: 2 }, { performance: 2, slot: 5 }])
    expect(fittingSources(selectPatch.fields[0]!, rigs)).toEqual(['performance'])
    expect(fittingSources(selectPatch.fields[0]!, row(selectRig, [{ performance: 3, slot: 4 }]))).toEqual([])
    expect(fittingSources(memory.fields[0]!, rigs)).toEqual(['performance', 'slot'])
  })

  it('never guesses across add-ons: another command starts with its fields open, a known one maps 1:1', () => {
    const rigs = row(selectRig, [{ performance: 1, slot: 2 }])
    expect(initialChoice(rigs, [selectPatch])).toEqual({ kind: 'unset' })
    expect(mapTo(rigs, selectPatch)).toEqual({ kind: 'map', type: 'mg30.selectPatch', fields: { program: undefined } })
    const mutes = row(mute, [{ channel: 3, on: true }])
    expect(initialChoice(mutes, [selectPatch, mute])).toEqual({ kind: 'map', type: 'mixer.mute', fields: { channel: { from: 'channel' }, on: { from: 'on' } } })
  })

  it('a choice is a mapping only when every field has a source', () => {
    expect(choiceMapping({ kind: 'map', type: 'mg30.selectPatch', fields: { program: undefined } }, [selectPatch])).toBeNull()
    expect(choiceMapping({ kind: 'map', type: 'mg30.selectPatch', fields: { program: { from: 'performance' } } }, [selectPatch])).toEqual({ type: 'mg30.selectPatch', fields: { program: { from: 'performance' } } })
    expect(choiceMapping({ kind: 'delete' }, [])).toBe('delete')
    expect(choiceMapping({ kind: 'unset' }, [selectPatch])).toBeNull()
  })
})
