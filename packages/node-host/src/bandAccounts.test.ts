import { beforeEach, describe, expect, it } from 'vitest'
import type { HostDatabases } from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'
import { createBandAccountsFor } from './bandAccounts.js'

const basic = (user: string, password: string) => 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64')

/** The band databases in a database host in this process (#964 cleanup). */
let config: HostDatabases
beforeEach(async () => {
  config = memoryDatabaseHost().databases
  await config.create('stageboard-band')
  await config.create('stageboard-other')
})

describe('the band accounts as the Host holds them (documents of the band database)', () => {
  it('writes a login, reads it back and lets the device in', async () => {
    const accountsFor = createBandAccountsFor(config, { iterations: 1000 })
    const { username, password } = await accountsFor('band').provisionDevice('p1', 'd1', false)
    expect(await (await config.open('stageboard-band'))!.get(`account:${username}`)).toMatchObject({ name: username })
    expect(await accountsFor('band').login(basic(username, password))).toEqual({ name: username, roles: ['member'] })
  })

  it('replaces a document it wrote before (a reissue) without a conflict', async () => {
    const accounts = createBandAccountsFor(config, { iterations: 1000 })('band')
    const first = await accounts.provisionDevice('p1', 'd1', false)
    const again = await accounts.provisionDevice('p1', 'd1', false)
    expect(await accounts.login(basic(first.username, first.password))).toBeNull()
    expect(await accounts.login(basic(again.username, again.password))).not.toBeNull()
  })

  it('is one instance per band - the remembered logins of one band are never another band\'s', async () => {
    const accountsFor = createBandAccountsFor(config, { iterations: 1000 })
    expect(accountsFor('band')).toBe(accountsFor('band'))
    const a = await accountsFor('band').provisionDevice('p1', 'd1', false)
    expect(await accountsFor('other').login(basic(a.username, a.password))).toBeNull()
  })

  it('says null (not an error) for a band whose database does not exist', async () => {
    const accountsFor = createBandAccountsFor(config, { iterations: 1000 })
    expect(await accountsFor('nobody').login(basic('stageboard-nobody-p~d', 'x'))).toBeNull()
  })

  it('passes a database error on instead of reading it as "no such account"', async () => {
    const broken: HostDatabases = { ...config, open: async () => { throw Object.assign(new Error('disk gone'), { status: 500 }) } }
    const accounts = createBandAccountsFor(broken, { iterations: 1000 })('band')
    await expect(accounts.hasPin('p1')).rejects.toThrow()
    await expect(accounts.login(basic('stageboard-band-p1~d', 'x'))).rejects.toThrow()
  })

  it('gives the host role to a device the band lists as a host, as the host asks for the list', async () => {
    const accountsFor = createBandAccountsFor(config, { iterations: 1000, hostDevices: async (workspaceId) => (workspaceId === 'band' ? ['tablet'] : []) })
    const tablet = await accountsFor('band').provisionDevice('p1', 'tablet', false)
    expect((await accountsFor('band').login(basic(tablet.username, tablet.password)))?.roles).toEqual(['member', 'host'])
    const elsewhere = await accountsFor('other').provisionDevice('p1', 'tablet', false) // listed in no other band
    expect((await accountsFor('other').login(basic(elsewhere.username, elsewhere.password)))?.roles).toEqual(['member'])
  })
})
