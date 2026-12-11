import { beforeEach, describe, expect, it, vi } from 'vitest'

// A tiny in-memory stand-in for pouchdb-browser, keyed by db name, so buildWorkspaceSnapshot/
// restoreWorkspaceSnapshot can be exercised without a real IndexedDB (unavailable under
// happy-dom) or a real database. One store per *workspace* now, not per collection - every
// kind shares one physical database (see workspaceDb.ts, #49 follow-up), discriminated by an
// `${kind}:` prefix on each doc's `_id` - so this fake's `allDocs` needs to honor
// startkey/endkey range filtering the same way the real database does, or two kinds in the same
// store would bleed into each other.
const stores = new Map<string, Map<string, { _id: string; _rev: string; [key: string]: unknown }>>()

function storeFor(name: string) {
  let store = stores.get(name)
  if (!store) {
    store = new Map()
    stores.set(name, store)
  }
  return store
}

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    private store: Map<string, { _id: string; _rev: string; [key: string]: unknown }>

    constructor(name: string) {
      this.store = storeFor(name)
    }

    async allDocs(options: { startkey?: string; endkey?: string } = {}) {
      let docs = [...this.store.values()]
      if (options.startkey !== undefined) docs = docs.filter((doc) => doc._id >= options.startkey!)
      if (options.endkey !== undefined) docs = docs.filter((doc) => doc._id <= options.endkey!)
      const rows = docs.map((doc) => ({ id: doc._id, key: doc._id, value: { rev: doc._rev }, doc }))
      return { rows, total_rows: rows.length, offset: 0 }
    }

    async bulkDocs(docs: { _id: string; _rev?: string; [key: string]: unknown }[]) {
      return docs.map((doc) => {
        const nextRev = `${(Number(doc._rev?.split('-')[0]) || 0) + 1}-fake`
        this.store.set(doc._id, { ...doc, _rev: nextRev } as { _id: string; _rev: string })
        return { ok: true, id: doc._id, rev: nextRev }
      })
    }
  },
}))

const { WrongBandCodeError } = await import('./workspaceSnapshot')
const {
  buildWorkspaceSnapshot,
  openSealed,
  parseWorkspaceSnapshot,
  restoreWorkspaceSnapshot,
  snapshotFileName,
} = await import('./workspaceSnapshot')

beforeEach(() => {
  // Emptied, not dropped: the band's database handle (workspaceDb.ts) keeps the store it was made with.
  for (const store of stores.values()) store.clear()
})

describe('parseWorkspaceSnapshot', () => {
  it('rejects invalid JSON', () => {
    expect(() => parseWorkspaceSnapshot('{not json')).toThrow(/JSON/)
  })

  it('rejects an unsupported version', () => {
    expect(() => parseWorkspaceSnapshot(JSON.stringify({ version: 99, collections: {} }))).toThrow(
      /Version/,
    )
  })

  it('rejects a file with no collections', () => {
    expect(() => parseWorkspaceSnapshot(JSON.stringify({ version: 1 }))).toThrow(/Daten/)
  })

  it('accepts a well-formed snapshot', () => {
    const snapshot = parseWorkspaceSnapshot(
      JSON.stringify({ version: 1, workspaceId: 'band-a', exportedAt: 'x', collections: {} }),
    )
    expect(snapshot.workspaceId).toBe('band-a')
  })
})

describe('buildWorkspaceSnapshot / restoreWorkspaceSnapshot', () => {
  it('round-trips documents through export and import', async () => {
    storeFor('stageboard-band-a').set('songs:song-1', {
      _id: 'songs:song-1',
      _rev: '1-abc',
      id: 'song-1',
      title: 'Wie ein schützender Engel',
    })

    const snapshot = await buildWorkspaceSnapshot('band-a')
    expect(snapshot.collections.songs).toHaveLength(1)

    await restoreWorkspaceSnapshot(snapshot, 'band-b')

    const restored = storeFor('stageboard-band-b').get('songs:song-1')
    expect(restored).toMatchObject({ id: 'song-1', title: 'Wie ein schützender Engel' })
  })

  it('re-stamps the current local revision instead of carrying over the exported one', async () => {
    storeFor('stageboard-band-a').set('songs:song-1', {
      _id: 'songs:song-1',
      _rev: '1-abc',
      id: 'song-1',
      title: 'Original',
    })
    const snapshot = await buildWorkspaceSnapshot('band-a')

    // The target already has its own, unrelated revision history for the same doc id.
    storeFor('stageboard-band-b').set('songs:song-1', {
      _id: 'songs:song-1',
      _rev: '7-local',
      id: 'song-1',
      title: 'Edited locally',
    })

    await restoreWorkspaceSnapshot(snapshot, 'band-b')

    const restored = storeFor('stageboard-band-b').get('songs:song-1')
    expect(restored?.title).toBe('Original')
    expect(restored?._rev.startsWith('8-')).toBe(true)
  })

  it('keeps two different kinds sharing one database from bleeding into each other', async () => {
    storeFor('stageboard-band-a').set('songs:song-1', {
      _id: 'songs:song-1',
      _rev: '1-abc',
      id: 'song-1',
      title: 'A Song',
    })
    storeFor('stageboard-band-a').set('setlists:setlist-1', {
      _id: 'setlists:setlist-1',
      _rev: '1-abc',
      id: 'setlist-1',
      name: 'A Setlist',
      entries: [],
      createdAt: 0,
    })

    const snapshot = await buildWorkspaceSnapshot('band-a')

    expect(snapshot.collections.songs).toHaveLength(1)
    expect(snapshot.collections.setlists).toHaveLength(1)
    expect(snapshot.collections.songs?.[0].id).toBe('song-1')
    expect(snapshot.collections.setlists?.[0].id).toBe('setlist-1')
  })

  it('restores correctly even from a backup exported before per-kind id prefixing existed', async () => {
    // Simulates an old-format export: `_id` was the bare application id, no `${kind}:` prefix.
    const snapshot = {
      version: 1,
      workspaceId: 'band-a',
      exportedAt: 'x',
      collections: {
        songs: [{ _id: 'song-1', _rev: '1-abc', id: 'song-1', title: 'Old Format' }],
      },
    }

    await restoreWorkspaceSnapshot(snapshot, 'band-b')

    const restored = storeFor('stageboard-band-b').get('songs:song-1')
    expect(restored).toMatchObject({ id: 'song-1', title: 'Old Format' })
  })
})

describe('what a backup holds (#1125)', () => {
  const put = (id: string, extra: Record<string, unknown> = {}) => storeFor('stageboard-band-a').set(id, { _id: id, _rev: '1-a', ...extra })

  it('takes every kind of the band database - the stage map and later kinds too', async () => {
    put('stage-equipment:kemper', { id: 'kemper', name: 'Kemper' })
    put('stage-setups:standard', { id: 'standard', positions: {} })
    put('stage-groups:g1', { id: 'g1', name: 'Marco' })
    put('band-settings:band', { id: 'band' })
    put('some-future-kind:x', { id: 'x' })

    const snapshot = await buildWorkspaceSnapshot('band-a')

    expect(Object.keys(snapshot.collections).sort()).toEqual(['band-settings', 'some-future-kind', 'stage-equipment', 'stage-groups', 'stage-setups'])
    await restoreWorkspaceSnapshot(snapshot, 'band-b')
    expect(storeFor('stageboard-band-b').get('stage-groups:g1')).toMatchObject({ name: 'Marco' })
    expect(storeFor('stageboard-band-b').get('some-future-kind:x')).toBeDefined()
  })

  it('seals the band code, logins, PIN verifiers and host roster with the band code (#1126)', async () => {
    put('account:marco', { pin: 'verifier' })
    put('anchor:a')
    put('hosts:h')
    put('workspace:access', { code: '12345678', name: 'Band A' })
    put('songs:s1', { id: 's1' })

    const snapshot = await buildWorkspaceSnapshot('band-a')

    expect(Object.keys(snapshot.collections)).toEqual(['songs'])
    expect(JSON.stringify(snapshot)).not.toContain('12345678')
    const sealed = await openSealed(snapshot, '12345678')
    expect(sealed.map((doc) => doc._id).sort()).toEqual(['account:marco', 'anchor:a', 'hosts:h', 'workspace:access'])
    await expect(openSealed(snapshot, '00000000')).rejects.toBeInstanceOf(WrongBandCodeError)
  })

  it('leaves out a moment\'s state and design documents, and seals nothing without a band code', async () => {
    put('async-jobs:j', { id: 'j' })
    put('alignment-session:s', { id: 's' })
    put('show-protection:p', { id: 'p' })
    put('_design/roster')
    put('account:marco')
    put('songs:s1', { id: 's1' })

    const snapshot = await buildWorkspaceSnapshot('band-a')

    expect(Object.keys(snapshot.collections)).toEqual(['songs'])
    expect(snapshot.sealed).toBeUndefined()
  })

  it('never restores those kinds from a file either', async () => {
    const snapshot = {
      version: 1,
      workspaceId: 'band-a',
      exportedAt: 'x',
      collections: { account: [{ _id: 'account:marco', _rev: '1-a', id: 'marco' }], 'Bad Kind': [{ _id: 'x', _rev: '1-a', id: 'x' }] },
    }

    await restoreWorkspaceSnapshot(snapshot, 'band-b')

    expect(storeFor('stageboard-band-b').size).toBe(0)
  })

  it('writes the opened sealed documents only when given - setting a band up again (#1126)', async () => {
    put('workspace:access', { code: '12345678', name: 'Band A' })
    put('account:marco', { roles: ['admin'] })
    put('songs:s1', { id: 's1' })
    const snapshot = await buildWorkspaceSnapshot('band-a')

    await restoreWorkspaceSnapshot(snapshot, 'band-b')
    expect(storeFor('stageboard-band-b').has('workspace:access')).toBe(false)

    await restoreWorkspaceSnapshot(snapshot, 'band-c', await openSealed(snapshot, '12345678'))
    expect(storeFor('stageboard-band-c').get('workspace:access')).toMatchObject({ code: '12345678', name: 'Band A' })
    expect(storeFor('stageboard-band-c').get('account:marco')).toMatchObject({ roles: ['admin'] })
    expect(storeFor('stageboard-band-c').get('songs:s1')).toBeDefined()
  })

  it('keeps the id of a document without an id field', async () => {
    put('logical-devices:dev-1', { name: 'Kemper' })
    await restoreWorkspaceSnapshot(await buildWorkspaceSnapshot('band-a'), 'band-b')
    expect(storeFor('stageboard-band-b').get('logical-devices:dev-1')).toMatchObject({ name: 'Kemper' })
  })
})

describe('the backup file name (#1097)', () => {
  // Local time on purpose: the stamp is when the person saved it, as their clock shows it.
  const exportedAt = new Date(2026, 11, 9, 18, 52).toISOString()

  it('starts with the local date and time, then band and member', () => {
    expect(snapshotFileName({ workspaceId: 'id-1', exportedAt, bandName: 'Abadschen', exportedBy: 'Marco' })).toBe('2026-12-09_18-52_StageBoard-Backup_Abadschen_Marco.zip')
  })

  it('keeps umlauts and spaces but nothing a file system dislikes', () => {
    expect(snapshotFileName({ workspaceId: 'id-1', exportedAt, bandName: 'Die Ärzte / Live: 2026?', exportedBy: 'Jürgen' })).toBe('2026-12-09_18-52_StageBoard-Backup_Die Ärzte - Live- 2026_Jürgen.zip')
  })

  it('takes the band id without a name and leaves out a missing member', () => {
    expect(snapshotFileName({ workspaceId: 'id-1', exportedAt })).toBe('2026-12-09_18-52_StageBoard-Backup_id-1.zip')
  })
})
