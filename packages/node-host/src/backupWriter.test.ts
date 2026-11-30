import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreDump } from './admin/restore.js'
import { writeGeneration } from './backupWriter.js'
import type { HostDatabases } from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'

let dir: string
let config: HostDatabases
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sb-backup-writer-'))
  mkdirSync(join(dir, 'data'))
  writeFileSync(join(dir, 'data', 'active-workspace.json'), '{}')
  mkdirSync(join(dir, 'certs'))
  writeFileSync(join(dir, 'certs', 'dev-cert.pem'), 'cert')
  mkdirSync(join(dir, 'stick'))
  config = memoryDatabaseHost().databases
  await config.create('stageboard-band')
  await config.create('not-a-band')
  await config.setSecurity('stageboard-band', { members: { names: [], roles: ['member'] } })
  const db = (await config.open('stageboard-band'))!
  const song = await db.put({ _id: 'song:1', title: 'TNT' })
  await db.put({ _id: 'song:1', _rev: song.rev, title: 'TNT (live)' })
  const gone = await db.put({ _id: 'song:2', title: 'Deleted' })
  await db.remove('song:2', gone.rev)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const options = (now: string) => ({ target: join(dir, 'stick'), keep: 2, dataDir: join(dir, 'data'), certsDir: join(dir, 'certs'), allowSameDisk: true, now: () => new Date(now) })

describe('a backup generation (#363), written by the host itself', () => {
  it('holds every band database with revisions and tombstones, the data and the certificates - and a restore brings the band back exactly', async () => {
    const result = await writeGeneration(config, options('2026-11-30T10:00:00Z'))
    expect(result).toMatchObject({ generation: 'stageboard-2026-11-30_1000', databases: 1, removedGenerations: 0 })
    const generation = join(dir, 'stick', result.generation)
    expect(readdirSync(generation).sort()).toEqual(['certs.tar.gz', 'data.tar.gz', 'databases', 'manifest.json'])
    expect(statSync(generation).mode & 0o077).toBe(0)
    const dump = JSON.parse(readFileSync(join(generation, 'databases', 'stageboard-band.json'), 'utf8'))
    expect(dump.security).toEqual({ members: { names: [], roles: ['member'] } })

    const elsewhere = memoryDatabaseHost().databases
    await restoreDump(elsewhere, dump, false)
    const restored = (await elsewhere.open('stageboard-band'))!
    const song = await restored.get('song:1', { revs: true })
    expect(song).toMatchObject({ title: 'TNT (live)', _rev: expect.stringMatching(/^2-/) })
    expect((song as unknown as { _revisions: { ids: string[] } })._revisions.ids).toHaveLength(2)
    // The deleted song comes back deleted - a device with an old copy must not bring it back.
    await expect(restored.get('song:2')).rejects.toMatchObject({ status: 404, reason: 'deleted' })
  })

  it('keeps the newest generations only, and refuses a target inside the data folder', async () => {
    for (const at of ['2026-11-28T10:00:00Z', '2026-11-29T10:00:00Z', '2026-11-30T10:00:00Z']) await writeGeneration(config, options(at))
    expect(readdirSync(join(dir, 'stick')).sort()).toEqual(['stageboard-2026-11-29_1000', 'stageboard-2026-11-30_1000'])
    mkdirSync(join(dir, 'data', 'backups'))
    await expect(writeGeneration(config, { ...options('2026-11-30T11:00:00Z'), target: join(dir, 'data', 'backups') })).rejects.toThrow('inside the data folder')
  })
})
