import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreDump } from './admin/restore.js'
import type { HostDatabases } from './database.js'
import { saveDeletedBand } from './deletedBand.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'

let dir: string
let config: HostDatabases
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'deleted-band-'))
  config = memoryDatabaseHost().databases
  await config.create('stageboard-band')
  await config.setSecurity('stageboard-band', { admins: { names: [], roles: ['admin'] } })
  const db = (await config.open('stageboard-band'))!
  await db.put({ _id: 'profiles:p1', name: 'Anna' })
  await db.put({ _id: 'account:stageboard-band-p1~d1', derived_key: 'abc' })
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('keeping a band that is being deleted (#362: a deleted band stays recoverable)', () => {
  it('writes every document and the access rules - and the restore brings them back', async () => {
    const file = await saveDeletedBand(config, 'band', dir, () => new Date('2026-11-19T10:30:00Z'))

    expect(file).toBe(join(dir, 'deleted-bands', 'stageboard-band-2026-11-19_1030', 'databases', 'stageboard-band.json'))
    const dump = JSON.parse(readFileSync(file!, 'utf-8'))
    expect(dump.db).toBe('stageboard-band')
    expect(dump.security).toEqual({ admins: { names: [], roles: ['admin'] } })
    expect(dump.docs.map((d: { _id: string }) => d._id).sort()).toEqual(['account:stageboard-band-p1~d1', 'profiles:p1'])

    const elsewhere = memoryDatabaseHost().databases
    expect(await restoreDump(elsewhere, dump, false)).toBe(2)
    expect(await (await elsewhere.open('stageboard-band'))!.get('profiles:p1')).toMatchObject({ name: 'Anna', _rev: dump.docs.find((d: { _id: string }) => d._id === 'profiles:p1')._rev })
    expect(await elsewhere.security('stageboard-band')).toEqual({ admins: { names: [], roles: ['admin'] } })
    await expect(restoreDump(elsewhere, dump, false)).rejects.toThrow('--force')
  })

  it('keeps the copy private to its owner - it holds logins and the access code', async () => {
    const file = await saveDeletedBand(config, 'band', dir)
    expect(statSync(file!).mode & 0o077).toBe(0)
  })

  it('says null for a database that is already gone - there is nothing to keep, and the delete goes on', async () => {
    expect(await saveDeletedBand(config, 'gone', dir)).toBeNull()
    expect(readdirSync(dir)).toEqual([])
  })

  it('passes any other failure on - a band must not be deleted when its copy could not be made', async () => {
    const broken: HostDatabases = { ...config, open: async () => Promise.reject(Object.assign(new Error('disk'), { status: 500 })) }
    await expect(saveDeletedBand(broken, 'band', dir)).rejects.toThrow()
  })
})
