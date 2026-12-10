import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { restoreBandZip } from './admin/restore.js'
import { writeGeneration } from './backupWriter.js'
import type { HostDatabases } from './database.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'

const CODE = '41066180'
let dir: string
let config: HostDatabases
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'sb-backup-writer-'))
  mkdirSync(join(dir, 'data', 'android'), { recursive: true })
  writeFileSync(join(dir, 'data', 'active-workspace.json'), '{}')
  writeFileSync(join(dir, 'data', 'android', 'release.jks'), 'key')
  mkdirSync(join(dir, 'data', 'stem-eval'))
  writeFileSync(join(dir, 'data', 'stem-eval', 'big.wav'), 'not the host file')
  mkdirSync(join(dir, 'certs'))
  writeFileSync(join(dir, 'certs', 'dev-cert.pem'), 'cert')
  mkdirSync(join(dir, 'audio', 'v1'), { recursive: true })
  writeFileSync(join(dir, 'audio', 'v1', 't1@2'), 'opus-bytes')
  mkdirSync(join(dir, 'stick'))
  config = memoryDatabaseHost().databases
  await config.create('stageboard-band')
  await config.create('not-a-band')
  const db = (await config.open('stageboard-band'))!
  await db.put({ _id: 'workspace:access', code: CODE, name: 'Band A' })
  await db.put({ _id: 'account:stageboard-band-p1~d1', derived_key: 'abc' })
  await db.put({ _id: 'songs:s1', id: 's1', title: 'TNT' })
  await db.put({
    _id: 'song-variants:v1',
    id: 'v1',
    songId: 's1',
    label: 'Original',
    tracks: [
      { id: 't1', label: 'Mix', fileRev: 2, mimeType: 'audio/ogg' },
      { id: 't2', label: 'Drums', kind: 'stem', mimeType: 'audio/ogg' },
    ],
  })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const options = (now: string) => ({
  target: join(dir, 'stick'),
  keep: 2,
  dataDir: join(dir, 'data'),
  certsDir: join(dir, 'certs'),
  audioDir: join(dir, 'audio'),
  allowSameDisk: true,
  now: () => new Date(now),
})

describe('a backup generation (#363): the band ZIP every device writes, one per band, and the Host file', () => {
  it('holds each band as a band ZIP with its audio and the host file - and the ZIP sets the band up again with its code', async () => {
    const result = await writeGeneration(config, options('2026-11-30T10:00:00Z'))
    expect(result).toMatchObject({ generation: 'stageboard-2026-11-30_1000', bands: 1, removedGenerations: 0, missingAudio: ['TNT – Drums'] })
    const generation = join(dir, 'stick', result.generation)
    const files = readdirSync(generation).sort()
    expect(files).toEqual([expect.stringMatching(/_StageBoard-Backup_Band A_Host\.zip$/), 'host.tar.gz', 'manifest.json'])
    expect(statSync(generation).mode & 0o077).toBe(0)
    expect(statSync(join(generation, files[0]!)).mode & 0o077).toBe(0)
    // The band code and the logins are sealed, not in the file in the open.
    const zip = readFileSync(join(generation, files[0]!), 'latin1')
    expect(zip).not.toContain(CODE)
    expect(zip).not.toContain('derived_key')
    // The host file: the signing key, the state and the certificates - not what the data folder holds besides.
    const listed = execFileSync('tar', ['-tzf', join(generation, 'host.tar.gz')], { encoding: 'utf8' })
    expect(listed).toContain('android/release.jks')
    expect(listed).toContain('active-workspace.json')
    expect(listed).toContain('certs/dev-cert.pem')
    expect(listed).not.toContain('stem-eval')

    const elsewhere = memoryDatabaseHost().databases
    const audioElsewhere = join(dir, 'audio-elsewhere')
    await expect(restoreBandZip(elsewhere, join(generation, files[0]!), '12345678', false, audioElsewhere)).rejects.toThrow()
    expect(await elsewhere.list()).not.toContain('stageboard-band')
    const restored = await restoreBandZip(elsewhere, join(generation, files[0]!), CODE, false, audioElsewhere)
    expect(restored).toMatchObject({ workspaceId: 'band', name: 'Band A', audio: 1 })
    const db = (await elsewhere.open('stageboard-band'))!
    expect(await db.get('workspace:access')).toMatchObject({ code: CODE, name: 'Band A' })
    expect(await db.get('account:stageboard-band-p1~d1')).toMatchObject({ derived_key: 'abc' })
    expect(await db.get('songs:s1')).toMatchObject({ title: 'TNT' })
    expect(await db.get('_design/roster')).toBeTruthy()
    expect(readFileSync(join(audioElsewhere, 'v1', 't1@2'), 'utf8')).toBe('opus-bytes')
    await expect(restoreBandZip(elsewhere, join(generation, files[0]!), CODE, false, audioElsewhere)).rejects.toThrow('--force')
  })

  it('keeps the newest generations only, and refuses a target inside the data folder', async () => {
    for (const at of ['2026-11-28T10:00:00Z', '2026-11-29T10:00:00Z', '2026-11-30T10:00:00Z']) await writeGeneration(config, options(at))
    expect(readdirSync(join(dir, 'stick')).sort()).toEqual(['stageboard-2026-11-29_1000', 'stageboard-2026-11-30_1000'])
    mkdirSync(join(dir, 'data', 'backups'))
    await expect(writeGeneration(config, { ...options('2026-11-30T11:00:00Z'), target: join(dir, 'data', 'backups') })).rejects.toThrow('inside the data folder')
    expect(existsSync(join(dir, 'data', 'backups', 'stageboard-2026-11-30_1100'))).toBe(false)
  })
})
