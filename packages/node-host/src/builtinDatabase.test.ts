import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startBuiltinDatabase } from './builtinDatabase.js'
import { createBandAccountsFor } from './bandAccounts.js'
import { ensureDb, getDoc, listDbs, putDoc, putSecurity } from './database.js'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sb-builtin-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

describe('the built-in database host (no separate database server, docs/25)', () => {
  it('keeps bands, logins and documents in files across a restart', async () => {
    const first = await startBuiltinDatabase({ dataDir: dir, user: 'admin', password: 'secret' })
    await ensureDb(first.databases, 'stageboard-band')
    const kai = await createBandAccountsFor(first.databases, { iterations: 1000 })('band').provisionDevice('kai', 'd1', false)
    await putDoc(first.databases, 'stageboard-band', { _id: 'song:1', title: 'TNT' })
    await first.close()

    const again = await startBuiltinDatabase({ dataDir: dir, user: 'admin', password: 'secret' })
    try {
      expect(await listDbs(again.databases)).toEqual(['stageboard-band'])
      expect(await createBandAccountsFor(again.databases)('band').login(basic(kai.username, kai.password))).toEqual({ name: kai.username, roles: ['member'] })
      expect(await getDoc(again.databases, 'stageboard-band', 'song:1')).toMatchObject({ title: 'TNT' })
    } finally {
      await again.close()
    }
  })

  it('keeps every revision - a bounded history crashes the host under replication, so none is set (#962)', async () => {
    const host = await startBuiltinDatabase({ dataDir: dir, user: 'admin', password: 'secret' })
    try {
      await ensureDb(host.databases, 'stageboard-band')
      const db = (await host.databases.open('stageboard-band'))!
      let rev: string | undefined
      for (let i = 0; i < 60; i++) rev = (await db.put({ _id: 'song:1', ...(rev ? { _rev: rev } : {}), title: `take ${i}` })).rev
      const doc = (await db.get('song:1', { revs: true })) as { _revisions: { ids: string[] } }
      expect(doc._revisions.ids.length).toBe(60)
    } finally {
      await host.close()
    }
  })

  it("a member's device writes into its band through `handle` (what `/db` reaches), the host's own code reads it directly", async () => {
    const host = await startBuiltinDatabase({ dataDir: dir, user: 'admin', password: 'secret' })
    try {
      await ensureDb(host.databases, 'stageboard-band')
      const kai = await createBandAccountsFor(host.databases, { iterations: 1000 })('band').provisionDevice('kai', 'd1', false)
      await putSecurity(host.databases, 'stageboard-band', { members: { names: [], roles: ['member'] } })
      const answer = await host.handle({ method: 'PUT', path: '/stageboard-band/setlist:1', query: {}, body: { name: 'Gig' }, authorization: basic(kai.username, kai.password) })
      expect(answer.status).toBe(201)
      expect(await getDoc(host.databases, 'stageboard-band', 'setlist:1')).toMatchObject({ name: 'Gig' })
      const stranger = await host.handle({ method: 'GET', path: '/stageboard-band/setlist:1', query: {}, authorization: basic('stranger', 'x') })
      expect(stranger.status).toBe(401)
    } finally {
      await host.close()
    }
  })
})
