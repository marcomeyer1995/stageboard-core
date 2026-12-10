import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreBandZip } from './admin/restore.js'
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
  await db.put({ _id: 'workspace:access', code: '12345678', name: 'Band A' })
  await db.put({ _id: 'profiles:p1', name: 'Anna' })
  await db.put({ _id: 'account:stageboard-band-p1~d1', derived_key: 'abc' })
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('keeping a band that is being deleted (#362: a deleted band stays recoverable)', () => {
  it('writes the band ZIP every backup is - and the restore brings the band back with its code', async () => {
    const file = await saveDeletedBand(config, 'band', dir, () => new Date('2026-11-19T10:30:00Z'), join(dir, 'audio'))

    expect(file).toMatch(new RegExp(`^${join(dir, 'deleted-bands')}/.*_StageBoard-Backup_Band A_Host\\.zip$`))
    const elsewhere = memoryDatabaseHost().databases
    expect(await restoreBandZip(elsewhere, file!, '12345678', false, join(dir, 'audio-elsewhere'))).toMatchObject({ workspaceId: 'band' })
    expect(await (await elsewhere.open('stageboard-band'))!.get('profiles:p1')).toMatchObject({ name: 'Anna' })
    expect(await (await elsewhere.open('stageboard-band'))!.get('account:stageboard-band-p1~d1')).toMatchObject({ derived_key: 'abc' })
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
