import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_MODELS, defaultStageMap, equipmentFrom, type DeviceInfoEntry } from 'shared-types'
import { observeMidiCables, resetFlapWatchForTests, unstableLinkIds } from './flapWatch'

const map = vi.hoisted(() => ({ state: { equipment: [] as unknown[], setups: [] as unknown[], front: {} } }))
vi.mock('../store/useStageMapStore', () => ({ useStageMapStore: { getState: () => map.state } }))

const entry = (midiOutputs: string[], lastSeenAt: number): DeviceInfoEntry => ({ ip: '10.0.0.2', os: 'Android', environment: 'native', syncStatus: 'idle', lastSeenAt, networkReachable: true, hostname: null, midiOutputs })

describe('flapWatch (#1036): counting runs without the "Prüfen" screen', () => {
  beforeEach(() => {
    resetFlapWatchForTests()
    const stageMap = defaultStageMap([{ id: 'redmi', name: 'Redmi' }])
    const setup = stageMap.setups[0]!
    stageMap.equipment.push(equipmentFrom(BUILTIN_MODELS.find((m) => m.id === 'amp-modeller')!, 'kemper', 'Kemper'))
    setup.links.push({ id: 'usb', from: { equipmentId: 'device:redmi', portId: 'usb' }, to: { equipmentId: 'kemper', portId: 'usb' }, signals: ['midi'], midiName: 'Kemper Player' })
    map.state = { equipment: stageMap.equipment, setups: [setup], front: {} }
  })

  it('three drops of the Redmi\'s port in its reports mark the cable unstable, read from module state only', () => {
    let t = 1_000_000
    for (let i = 0; i < 3; i++) {
      for (const ports of [['Kemper Player'], []]) {
        observeMidiCables({ devices: { redmi: entry(ports, t) } }, null, t)
        t += 5_000
      }
    }
    expect([...unstableLinkIds(t)]).toEqual(['usb'])
    expect(unstableLinkIds(t + 11 * 60_000).size).toBe(0)
  })

  it('two drops are not enough', () => {
    let t = 1_000_000
    for (let i = 0; i < 2; i++) {
      for (const ports of [['Kemper Player'], []]) {
        observeMidiCables({ devices: { redmi: entry(ports, t) } }, null, t)
        t += 5_000
      }
    }
    expect(unstableLinkIds(t).size).toBe(0)
  })
})
