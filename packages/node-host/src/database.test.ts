import { createBandAccountsFor } from './bandAccounts.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allDocs,
  deleteDb,
  deleteDocUnless,
  ensureDb,
  getDoc,
  listDbs,
  putDoc,
  putDocWithRetry,
  putSecurity,
  waitForChange,
  type HostDatabases,
} from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'

// database.ts against the database host, in this process (#964 cleanup).
let host: ReturnType<typeof memoryDatabaseHost>
let config: HostDatabases

beforeAll(() => {
  host = memoryDatabaseHost()
  config = host.databases
})

afterAll(async () => {
  await host.close()
})

describe('database.ts against the database host in this process', () => {
  it('bands, logins and access rules', async () => {
    await ensureDb(config, 'stageboard-a')
    await ensureDb(config, 'stageboard-a')
    expect(await listDbs(config)).toEqual(['stageboard-a'])
    await putSecurity(config, 'stageboard-a', { members: { names: [], roles: ['member'] } })
    const accounts = createBandAccountsFor(config, { iterations: 1000 })('a')
    const kai = await accounts.provisionDevice('kai', 'd1', false)
    const basic = (password: string) => `Basic ${Buffer.from(`${kai.username}:${password}`).toString('base64')}`
    expect(await accounts.login(basic(kai.password))).toEqual({ name: kai.username, roles: ['member'] })
    expect(await accounts.login(basic('other'))).toBeNull()
    await accounts.setAdmin('kai', true)
    expect((await accounts.login(basic(kai.password)))?.roles).toEqual(['member', 'admin'])
    await accounts.removeMember('kai')
    expect(await accounts.login(basic(kai.password))).toBeNull()
  })

  it('documents, retries, conditional delete, waiting for a change', async () => {
    await ensureDb(config, 'stageboard-b')
    await putDoc(config, 'stageboard-b', { _id: 'plugin:x', on: true })
    expect(await getDoc(config, 'stageboard-b', 'plugin:x')).toMatchObject({ on: true })
    await putDocWithRetry<{ _id: string; _rev?: string; n: number }>(config, 'stageboard-b', 'counter', (old) => ({ _id: 'counter', ...(old?._rev ? { _rev: old._rev } : {}), n: (old?.n ?? 0) + 1 }))
    await putDocWithRetry<{ _id: string; _rev?: string; n: number }>(config, 'stageboard-b', 'counter', (old) => ({ _id: 'counter', ...(old?._rev ? { _rev: old._rev } : {}), n: (old?.n ?? 0) + 1 }))
    expect(await getDoc(config, 'stageboard-b', 'counter')).toMatchObject({ n: 2 })
    expect(await allDocs(config, 'stageboard-b', { startkey: 'plugin:', endkey: 'plugin:￿' })).toHaveLength(1)
    expect(await deleteDocUnless(config, 'stageboard-b', 'plugin:x', () => 'busy' as const)).toBe('busy')
    expect(await deleteDocUnless(config, 'stageboard-b', 'plugin:x', () => null)).toBe('deleted')

    const info = await (await config.open('stageboard-b'))!.info()
    const quiet = await waitForChange(config, 'stageboard-b', String(info.update_seq), 50)
    expect(quiet).toMatchObject({ changed: false, lastSeq: String(info.update_seq) })
    const waiting = waitForChange(config, 'stageboard-b', String(info.update_seq), 1500)
    await putDoc(config, 'stageboard-b', { _id: 'show-state', playing: true })
    expect(await waiting).toMatchObject({ changed: true, ids: ['show-state'] })

    await deleteDb(config, 'stageboard-b')
    expect(await listDbs(config)).not.toContain('stageboard-b')
  })

  it('a missing document is null, a missing database is gone either way, a conflicting putDoc is let go, access rules read back', async () => {
    await ensureDb(config, 'stageboard-c')
    expect(await getDoc(config, 'stageboard-c', 'nothing')).toBeNull()
    await putDoc(config, 'stageboard-c', { _id: 'heartbeat', n: 1 })
    await putDoc(config, 'stageboard-c', { _id: 'heartbeat', n: 2 })
    expect(await getDoc(config, 'stageboard-c', 'heartbeat')).toMatchObject({ n: 1 })
    await putSecurity(config, 'stageboard-c', { admins: { names: [], roles: ['admin'] }, members: { names: [], roles: ['member', 'admin'] } })
    expect(await config.security('stageboard-c')).toEqual({ admins: { names: [], roles: ['admin'] }, members: { names: [], roles: ['member', 'admin'] } })
    await deleteDb(config, 'stageboard-c')
    await deleteDb(config, 'stageboard-c')
    await expect(allDocs(config, 'stageboard-c')).rejects.toThrow('does not exist')
  })
})
