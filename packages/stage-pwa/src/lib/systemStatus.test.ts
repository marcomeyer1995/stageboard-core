import { describe, expect, it } from 'vitest'
import type { StageEquipment } from 'shared-types'
import type { LiveState, StageLive } from './stageLive'
import { systemStatusEntries, type SystemStatusInput } from './systemStatus'

function box(id: string, kind: StageEquipment['kind'], name = id): StageEquipment {
  return { id, name, modelId: kind, kind, sounds: false, ports: [], routing: null, deviceId: null, listener: null }
}

const host = box('host', 'host-computer', 'Host')
const tabletA = box('a', 'stageboard', 'Tablet Marco')
const tabletB = box('b', 'stageboard', 'Tablet Caro')
const tabletC = box('c', 'stageboard', 'Handy Kai')
const kemper = box('kemper', 'amp-modeller', 'Kemper Marco')
const mixer = box('pult', 'mixer', 'Pult')
const di = box('di', 'di-box', 'DI')
const hall = box('hall', 'hall', 'Saal')

const OK: LiveState = { status: 'ok', notes: [{ status: 'ok', key: 'online' }] }

function input(equipment: Record<string, LiveState>, extra: Partial<SystemStatusInput> = {}): SystemStatusInput {
  const live: StageLive = { equipment, links: {} }
  return { live, equipment: [host, tabletA, tabletB, tabletC, kemper, mixer, di, hall], nameOf: (e) => e.name, addons: [], ...extra }
}

const allGreen = {
  host: { status: 'ok', notes: [{ status: 'ok', key: 'serverOnline' }] },
  a: OK,
  b: OK,
  c: OK,
  kemper: { status: 'ok', notes: [{ status: 'ok', key: 'driverOnline', name: 'Kemper' }] },
  pult: { status: 'ok', notes: [{ status: 'ok', key: 'driverOnline', name: 'Pult' }] },
  di: { status: 'off', notes: [] },
  hall: { status: 'off', notes: [] },
} satisfies Record<string, LiveState>

describe('systemStatusEntries (#1148)', () => {
  it('waits for the live layer before saying anything', () => {
    const status = systemStatusEntries({ ...input({}), live: null })
    expect(status).toMatchObject({ loading: true, noSetup: false, entries: [], exceptions: [] })
  })

  it('without a stage map there is nothing to wait for', () => {
    expect(systemStatusEntries({ ...input({}), live: null, noSetup: true })).toMatchObject({ loading: false, noSetup: true })
  })

  it('all green: no exceptions, counts the devices that report - not the DI box or the hall', () => {
    const status = systemStatusEntries(input(allGreen))
    expect(status.exceptions).toEqual([])
    expect(status.devices).toBe(6)
    expect(status.entries.map((e) => e.name)).toEqual(['Host', 'Handy Kai', 'Tablet Caro', 'Tablet Marco', 'Kemper Marco', 'Pult'])
  })

  it('a tablet offline and the Kemper not answering are faults, by the names the band gave them, faults first', () => {
    const status = systemStatusEntries(
      input({
        ...allGreen,
        b: { status: 'error', notes: [{ status: 'error', key: 'offline' }] },
        kemper: { status: 'error', notes: [{ status: 'error', key: 'driverSilent', name: 'Kemper' }] },
      }),
    )
    expect(status.exceptions.map((e) => [e.name, e.status, e.group])).toEqual([
      ['Tablet Caro', 'error', 'band'],
      ['Kemper Marco', 'error', 'gear'],
    ])
    expect(status.faults).toBe(2)
    expect(status.entries[0]!.name).toBe('Tablet Caro')
  })

  it('a hint (low battery) is an exception, but no fault', () => {
    const status = systemStatusEntries(input({ ...allGreen, a: { status: 'warning', notes: [{ status: 'ok', key: 'online' }, { status: 'warning', key: 'batteryLow', pct: 12 }] } }))
    expect(status).toMatchObject({ faults: 0, warnings: 1 })
    expect(status.exceptions[0]!.name).toBe('Tablet Marco')
  })

  it('a device not here today is grey: listed at the end, no exception, not counted', () => {
    const status = systemStatusEntries(input({ ...allGreen, c: { status: 'off', notes: [{ status: 'off', key: 'notHere' }] } }))
    expect(status.exceptions).toEqual([])
    expect(status.devices).toBe(5)
    expect(status.entries[status.entries.length - 1]!.name).toBe('Handy Kai')
  })

  it('the Host not answering comes before the other faults', () => {
    const status = systemStatusEntries(input({ ...allGreen, host: { status: 'error', notes: [{ status: 'error', key: 'serverOffline' }] }, a: { status: 'error', notes: [{ status: 'error', key: 'outputMissing', sources: ['click'] }] } }))
    expect(status.exceptions.map((e) => e.name)).toEqual(['Host', 'Tablet Marco'])
  })

  it('in the Gig: nobody holding the Master is a fault, first of all', () => {
    const status = systemStatusEntries(input({ ...allGreen, b: { status: 'error', notes: [{ status: 'error', key: 'offline' }] } }, { master: { holderName: null } }))
    expect(status.exceptions.map((e) => e.group)).toEqual(['master', 'band'])
    expect(status.exceptions[0]!.notes).toEqual([{ status: 'error', key: 'noMaster' }])
  })

  it('in the Gig: the Master held is fine and named; outside the Gig no Master entry at all', () => {
    expect(systemStatusEntries(input(allGreen, { master: { holderName: 'Tablet Marco' } })).entries[0]).toMatchObject({ group: 'master', status: 'ok', name: 'Tablet Marco' })
    expect(systemStatusEntries(input(allGreen)).entries.some((e) => e.group === 'master')).toBe(false)
  })

  it('an add-on without a device shows only when it reports a fault, by its display name', () => {
    const status = systemStatusEntries(input(allGreen, { addons: [{ id: 'piper', name: 'Ansagen-Stimme', error: true }, { id: 'chords', name: 'Akkord-Import', error: false }] }))
    expect(status.exceptions.map((e) => [e.name, e.group])).toEqual([['Ansagen-Stimme', 'addon']])
    expect(status.entries.some((e) => e.name === 'Akkord-Import')).toBe(false)
    expect(status.devices).toBe(6)
  })
})
