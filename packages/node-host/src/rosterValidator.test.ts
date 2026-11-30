import { describe, expect, it } from 'vitest'
import type { HostDatabases } from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'
import { ROSTER_VALIDATOR_SOURCE, updateRosterValidators } from './workspaceProvisioning.js'

describe('updateRosterValidators (#16)', () => {
  it('replaces outdated validators of StageBoard bands only, and leaves current ones alone', async () => {
    const config = memoryDatabaseHost().databases
    for (const db of ['stageboard-old', 'stageboard-new', 'other']) await config.create(db)
    await (await config.open('stageboard-old'))!.put({ _id: '_design/roster', validate_doc_update: 'function(){}' })
    await (await config.open('stageboard-new'))!.put({ _id: '_design/roster', validate_doc_update: ROSTER_VALIDATOR_SOURCE })
    await (await config.open('other'))!.put({ _id: '_design/roster', validate_doc_update: 'function(){}' })
    expect(await updateRosterValidators(config)).toEqual(['stageboard-old'])
    expect(await (await config.open('stageboard-old'))!.get('_design/roster')).toMatchObject({ validate_doc_update: ROSTER_VALIDATOR_SOURCE })
    expect((await (await config.open('stageboard-new'))!.get('_design/roster'))._rev).toMatch(/^1-/)
    expect(await (await config.open('other'))!.get('_design/roster')).toMatchObject({ validate_doc_update: 'function(){}' })
  })

  it('one failing band does not stop the others - it is reported (#401 review)', async () => {
    const real = memoryDatabaseHost().databases
    for (const db of ['stageboard-broken', 'stageboard-old']) await real.create(db)
    await (await real.open('stageboard-old'))!.put({ _id: '_design/roster', validate_doc_update: 'function(){}' })
    const config: HostDatabases = { ...real, open: async (name) => (name === 'stageboard-broken' ? Promise.reject(Object.assign(new Error('disk'), { status: 500 })) : real.open(name)) }
    const failed: string[] = []
    expect(await updateRosterValidators(config, (db) => failed.push(db))).toEqual(['stageboard-old'])
    expect(failed).toEqual(['stageboard-broken'])
  })
})

describe('roster validator - band settings', () => {
  // The validator is plain ES5 source for the database; evaluated here the same way.
  const validate = new Function(`return ${ROSTER_VALIDATOR_SOURCE}`)() as (doc: { _id: string }, old: unknown, ctx: { roles: string[] }) => void

  it('only a band admin may change the band settings (Geprobt period, 2026-10-07)', () => {
    expect(() => validate({ _id: 'band-settings:band' }, null, { roles: ['member'] })).toThrow()
    expect(() => validate({ _id: 'band-settings:band' }, null, { roles: ['admin'] })).not.toThrow()
    expect(() => validate({ _id: 'setlists:x' }, null, { roles: ['member'] })).not.toThrow()
  })
})

describe('roster validator - band accounts (#960)', () => {
  const validate = new Function(`return ${ROSTER_VALIDATOR_SOURCE}`)() as (doc: { _id: string; _deleted?: boolean }, old: unknown, ctx: { name?: string; roles: string[] }) => void

  it('only a host (or the server admin) writes logins and PIN verifiers - not a member, not even a band admin\'s device', () => {
    for (const id of ['account:stageboard-band-p1~d1', 'anchor:p1']) {
      expect(() => validate({ _id: id }, null, { roles: ['member'] })).toThrow()
      expect(() => validate({ _id: id }, null, { roles: ['member', 'admin'] })).toThrow()
      expect(() => validate({ _id: id, _deleted: true }, null, { roles: ['member'] })).toThrow()
      expect(() => validate({ _id: id }, null, { roles: ['member', 'host'] })).not.toThrow()
      expect(() => validate({ _id: id }, null, { roles: ['_admin'] })).not.toThrow()
    }
  })

  it('leaves every other document alone', () => {
    expect(() => validate({ _id: 'accounts-note' }, null, { roles: ['member'] })).not.toThrow()
  })
})

describe('roster validator - server tablets (docs/25 §6c)', () => {
  const validate = new Function(`return ${ROSTER_VALIDATOR_SOURCE}`)() as (doc: { _id: string; _deleted?: boolean }, old: unknown, ctx: { name?: string; roles: string[] }) => void
  const redmi = { name: 'stageboard-band-p1~dev-redmi', roles: ['member'] }

  it('only the tablet itself writes its certificate entry - not another tablet, not a band admin', () => {
    expect(() => validate({ _id: 'hosts:dev-redmi' }, null, redmi)).not.toThrow()
    expect(() => validate({ _id: 'hosts:dev-redmi' }, null, { name: 'stageboard-band-p2~dev-fire', roles: ['member', 'admin'] })).toThrow()
    // A device id that only ends like another one is not that device.
    expect(() => validate({ _id: 'hosts:dev-redmi' }, null, { name: 'stageboard-band-p1~xdev-redmi', roles: ['member'] })).toThrow()
    expect(() => validate({ _id: 'hosts:other-redmi' }, null, redmi)).toThrow()
    expect(() => validate({ _id: 'hosts:dev-redmi' }, null, { roles: ['_admin'] })).not.toThrow()
  })

  it('a band admin may remove an old entry', () => {
    expect(() => validate({ _id: 'hosts:dev-redmi', _deleted: true }, null, { name: 'stageboard-band-p2~dev-fire', roles: ['member', 'admin'] })).not.toThrow()
    expect(() => validate({ _id: 'hosts:dev-redmi', _deleted: true }, null, { name: 'stageboard-band-p3~dev-x', roles: ['member'] })).toThrow()
  })
})
