import { describe, expect, it } from 'vitest'
import { BUILTIN_MODELS, equipmentFrom, monitorMixes, mixerInputs, myMonitorMix, type StageLink, type StageMap } from './stageMap.js'

const model = (id: string) => BUILTIN_MODELS.find((m) => m.id === id)!
const cable = (id: string, from: [string, string, number?], to: [string, string, number?], width?: number): StageLink => ({
  id,
  from: { equipmentId: from[0], portId: from[1], ...(from[2] ? { channel: from[2] } : {}) },
  to: { equipmentId: to[0], portId: to[1], ...(to[2] ? { channel: to[2] } : {}) },
  signals: ['audio'],
  ...(width ? { width } : {}),
})

// A desk (generic model: 16 inputs, Main, Aux 1-4). Aux 2 -> in-ear sender -> beltpack -> whoever is signed in on the Redmi; Aux 3 -> a wedge for
// Caro (by profile). Vocals on input 1, a guitar through a DI box on input 5, a stereo keyboard on 7-8.
const equipment = [
  equipmentFrom(model('mixer'), 'desk', 'CQ-18T'),
  equipmentFrom(model('iem-sender'), 'tx', 'In-Ear-Sender'),
  equipmentFrom(model('iem-receiver'), 'rx', 'Beltpack Marco'),
  equipmentFrom(model('person'), 'me', 'Angemeldet', { listener: { kind: 'signed-in', deviceId: 'redmi' } }),
  equipmentFrom(model('wedge'), 'wedge', 'Monitor Caro'),
  equipmentFrom(model('person'), 'caro', 'Caro', { listener: { kind: 'profile', profileId: 'p-caro' } }),
  equipmentFrom(model('microphone'), 'mic', 'Gesang Marco'),
  equipmentFrom(model('instrument'), 'guitar', 'Gitarre Caro'),
  equipmentFrom(model('di-box'), 'di', 'DI-Box'),
  equipmentFrom(model('instrument'), 'keys', 'Keys'),
]
const links = [
  cable('l1', ['desk', 'aux', 2], ['tx', 'in', 1]),
  cable('l2', ['tx', 'out'], ['rx', 'in']),
  cable('l3', ['rx', 'phones'], ['me', 'ears']),
  cable('l4', ['desk', 'aux', 3], ['wedge', 'in']),
  cable('l5', ['wedge', 'out'], ['caro', 'ears']),
  cable('l6', ['mic', 'out'], ['desk', 'in', 1]),
  cable('l7', ['guitar', 'out'], ['di', 'in']),
  cable('l8', ['di', 'out'], ['desk', 'in', 5]),
  cable('l9', ['keys', 'out'], ['desk', 'in', 7], 2),
]
const map: StageMap = {
  equipment,
  setups: [{ id: 'standard', name: 'Standard', positions: Object.fromEntries(equipment.map((e, i) => [e.id, { x: i, y: 0 }])), links, routing: {} }],
}

describe('my monitor mix from the stage map (architecture review point 2)', () => {
  it('a desk\'s monitor mixes are its outputs other than main, numbered as the desk counts them, with who hears each', () => {
    const mixes = monitorMixes(map, 'standard')
    expect(mixes.map((m) => [m.mix, m.portId, m.channel])).toEqual([
      [1, 'aux', 1],
      [2, 'aux', 2],
      [3, 'aux', 3],
      [4, 'aux', 4],
    ])
    expect(mixes.find((m) => m.mix === 2)!.listenerIds).toEqual(['me'])
  })

  it('the inputs are named after their sources - through a DI box, a stereo cable on two channels', () => {
    expect(mixerInputs(map, 'standard', 'desk')).toEqual([
      { channel: 1, name: 'Gesang Marco' },
      { channel: 5, name: 'Gitarre Caro' },
      { channel: 7, name: 'Keys 1' },
      { channel: 8, name: 'Keys 2' },
    ])
  })

  it('my mix: signed in on the Redmi, Aux 2 reaches me; Caro by her profile gets Aux 3 over her wedge', () => {
    const mine = myMonitorMix(map, { profileId: null, deviceId: 'redmi' })!
    expect([mine.mix.mixerName, mine.mix.mix]).toEqual(['CQ-18T', 2])
    expect(mine.inputs.map((i) => i.channel)).toEqual([1, 5, 7, 8])
    expect(myMonitorMix(map, { profileId: 'p-caro', deviceId: 'fire' })!.mix.mix).toBe(3)
  })

  it('no way from a desk to me on the map: nothing - never a guess', () => {
    expect(myMonitorMix(map, { profileId: 'p-hemme', deviceId: 'fire' })).toBeNull()
    expect(myMonitorMix({ ...map, setups: [{ ...map.setups[0]!, links: links.filter((l) => l.id !== 'l2') }] }, { profileId: null, deviceId: 'redmi' })).toBeNull()
  })
})
