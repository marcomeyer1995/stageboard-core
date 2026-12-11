import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { createBandAccountsFor } from './bandAccounts.js'
import type { HostDatabases } from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'
import {
  deprovisionWorkspace,
  deviceUsername,
  getAccessCode,
  getOrCreateAccessCode,
  listWorkspaces,
  memberUsername,
  provisionWorkspace,
  renameWorkspace,
  setMasterMode,
  rotateAccessCode,
  WorkspaceAlreadyProvisionedError,
  workspaceDbName,
} from './workspaceProvisioning.js'

/** A fresh database host in this process for every test (#964 cleanup). */
let config: HostDatabases
beforeEach(() => {
  config = memoryDatabaseHost().databases
})
const db = async (name: string) => (await config.open(name))!
const accessDoc = async (workspaceId: string) => (await db(workspaceDbName(workspaceId))).get('workspace:access') as Promise<Record<string, unknown>>
const withBand = async (workspaceId: string, access?: Record<string, unknown>) => {
  await config.create(workspaceDbName(workspaceId))
  if (access) await (await db(workspaceDbName(workspaceId))).put({ _id: 'workspace:access', ...access })
}

describe('workspaceDbName / memberUsername / deviceUsername', () => {
  it('derive the same stageboard-<id> name stage-pwa\'s localDbName() uses', () => {
    expect(workspaceDbName('band-a')).toBe('stageboard-band-a')
    expect(memberUsername('band-a', 'p1')).toBe('stageboard-band-a-p1')
  })

  it('deviceUsername appends the device id onto the profile\'s own anchor username', () => {
    expect(deviceUsername('band-a', 'p1', 'device-1')).toBe('stageboard-band-a-p1~device-1')
  })
})


describe('provisionWorkspace', () => {
  const founder = (workspaceId: string) => ({ accounts: createBandAccountsFor(config, { iterations: 1000 })(workspaceId), deviceId: 'dev-1' })

  it('creates the database, a role-based security doc, a static roster validator, the standing access-code doc, and the founder\'s own admin login as a document of the band', async () => {
    const result = await provisionWorkspace(config, 'band-c', 'p1', 'Band C', founder('band-c'))

    expect(result.username).toBe('stageboard-band-c-p1~dev-1')
    expect(result.password.length).toBeGreaterThan(10)
    expect(await config.list()).toEqual(['stageboard-band-c'])
    expect(await config.security('stageboard-band-c')).toEqual({ admins: { names: [], roles: ['admin'] }, members: { names: [], roles: ['member', 'admin'] } })

    const designDoc = (await (await db('stageboard-band-c')).get('_design/roster')) as { validate_doc_update: string }
    expect(designDoc.validate_doc_update).toContain('profiles:')
    // Role-based, not one hardcoded username - never needs to change as members are added/removed/promoted.
    expect(designDoc.validate_doc_update).toContain('userCtx.roles')
    expect(designDoc.validate_doc_update).toContain("indexOf('admin')")

    expect(await accessDoc('band-c')).toMatchObject({ code: expect.stringMatching(/^\d{8}$/), name: 'Band C' })

    // The founder's login is a document of the band: a verifier and the admin role, never the password.
    const login = await (await db('stageboard-band-c')).get('account:stageboard-band-c-p1~dev-1')
    expect(login).toMatchObject({ roles: ['member', 'admin'], pbkdf2_prf: 'sha256' })
    expect(JSON.stringify(login)).not.toContain(result.password)
  })

  it('throws WorkspaceAlreadyProvisionedError for a band that already has its database - without touching anything', async () => {
    await withBand('band-a')
    await expect(provisionWorkspace(config, 'band-a', 'p1', 'Band A', founder('band-a'))).rejects.toThrow(WorkspaceAlreadyProvisionedError)
    expect((await (await db('stageboard-band-a')).info()).doc_count).toBe(0)
  })
})

describe('access code (2026-09-01 WiFi-style redesign)', () => {
  it('getAccessCode returns null for a workspace with no access-code doc yet', async () => {
    await withBand('band-c')
    expect(await getAccessCode(config, 'band-c')).toBeNull()
  })

  it('getAccessCode reads the existing code and name', async () => {
    await withBand('band-c', { code: '12345678', name: 'Band C' })
    expect(await getAccessCode(config, 'band-c')).toEqual({ code: '12345678', name: 'Band C' })
  })

  it('getOrCreateAccessCode returns the existing doc untouched when one already exists', async () => {
    await withBand('band-c', { code: '12345678', name: 'Band C' })
    expect(await getOrCreateAccessCode(config, 'band-c', 'fallback-name')).toEqual({ code: '12345678', name: 'Band C' })
    expect((await accessDoc('band-c'))._rev).toMatch(/^1-/) // no write
  })

  it('getOrCreateAccessCode lazily creates one with the fallback name when none exists yet - the pre-existing-workspace backfill path', async () => {
    await withBand('band-c')
    const result = await getOrCreateAccessCode(config, 'band-c', 'band-c')
    expect(result.name).toBe('band-c')
    expect(result.code).toMatch(/^\d{8}$/)
    expect(await accessDoc('band-c')).toMatchObject({ code: result.code, name: 'band-c' })
  })

  it('rotateAccessCode keeps the existing name but generates a fresh code', async () => {
    await withBand('band-c', { code: '11111111', name: 'Band C' })
    const newCode = await rotateAccessCode(config, 'band-c')
    expect(newCode).toMatch(/^\d{8}$/)
    expect(newCode).not.toBe('11111111')
    expect(await accessDoc('band-c')).toMatchObject({ code: newCode, name: 'Band C' })
  })

  it('renameWorkspace keeps the existing code and the master mode (#58, #85) but changes the name', async () => {
    await withBand('band-c', { code: '11111111', name: 'Band C', masterMode: 'account' })
    await renameWorkspace(config, 'band-c', 'The Renamed Band')
    expect(await accessDoc('band-c')).toMatchObject({ code: '11111111', name: 'The Renamed Band', masterMode: 'account' })
  })

  it('setMasterMode writes the mode and keeps code and name (#85)', async () => {
    await withBand('band-c', { code: '22222222', name: 'Band C' })
    await setMasterMode(config, 'band-c', 'account')
    expect(await accessDoc('band-c')).toMatchObject({ code: '22222222', name: 'Band C', masterMode: 'account' })
  })

  it('renameWorkspace backfills a fresh access-code doc for a workspace that never had one', async () => {
    await withBand('band-c')
    await renameWorkspace(config, 'band-c', 'Fresh Name')
    expect(await accessDoc('band-c')).toMatchObject({ name: 'Fresh Name', code: expect.stringMatching(/^\d{8}$/) })
  })

  it('renameWorkspace reads again on a write conflict - another writer\'s change is not lost', async () => {
    await withBand('band-c', { code: '11111111', name: 'Band C' })
    const real = await db('stageboard-band-c')
    let raced = false
    // Another writer changes the doc between the read and the write, once.
    const racing: HostDatabases = {
      ...config,
      open: async (name) => {
        const store = await config.open(name)
        if (!store || raced) return store
        return new Proxy(store, {
          get: (target, key) =>
            key === 'put'
              ? async (doc: Record<string, unknown>) => {
                  if (!raced) {
                    raced = true
                    const current = await real.get('workspace:access')
                    await real.put({ ...current, masterMode: 'account' })
                  }
                  return target.put(doc as never)
                }
              : Reflect.get(target, key, target),
        })
      },
    }
    await renameWorkspace(racing, 'band-c', 'The Renamed Band')
    expect(await accessDoc('band-c')).toMatchObject({ code: '11111111', name: 'The Renamed Band', masterMode: 'account' })
  })

  it('listWorkspaces lists the stageboard-* databases only and resolves each one\'s display name', async () => {
    await withBand('band-a', { code: '11111111', name: 'Band A' })
    await withBand('band-c', { code: '22222222', name: 'Band C' })
    await config.create('other')
    expect(await listWorkspaces(config)).toEqual([
      { workspaceId: 'band-a', workspaceName: 'Band A' },
      { workspaceId: 'band-c', workspaceName: 'Band C' },
    ])
  })
})

describe('deprovisionWorkspace', () => {
  const withStateDir = async (run: (dir: string) => Promise<void>) => {
    const dir = mkdtempSync(join(tmpdir(), 'deprovision-'))
    const before = process.env.STAGEBOARD_STATE_DIR
    process.env.STAGEBOARD_STATE_DIR = dir
    try {
      await run(dir)
    } finally {
      if (before === undefined) delete process.env.STAGEBOARD_STATE_DIR
      else process.env.STAGEBOARD_STATE_DIR = before
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('keeps a copy, then deletes the database - the logins and PIN verifiers are documents of it, so they go with it', async () => {
    await withStateDir(async (dir) => {
      await withBand('band-c', { code: '1', name: 'C' })
      const copy = await deprovisionWorkspace(config, 'band-c')
      expect(await config.list()).toEqual([])
      expect(readdirSync(`${dir}/deleted-bands`)).toHaveLength(1)
      expect(copy).toMatch(new RegExp(`^${dir}/deleted-bands/.*_StageBoard-Backup_C_Host\\.zip$`))
    })
  })

  it('does not delete a band whose copy could not be made', async () => {
    await withStateDir(async () => {
      await withBand('band-c')
      const broken: HostDatabases = { ...config, open: async () => Promise.reject(Object.assign(new Error('disk'), { status: 500 })) }
      await expect(deprovisionWorkspace(broken, 'band-c')).rejects.toThrow()
      expect(await config.list()).toEqual(['stageboard-band-c'])
    })
  })

  it('tolerates an already-gone database', async () => {
    await withStateDir(async () => {
      await expect(deprovisionWorkspace(config, 'band-c')).resolves.toBeNull()
    })
  })
})
