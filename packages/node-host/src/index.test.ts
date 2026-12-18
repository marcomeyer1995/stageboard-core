import { pbkdf2Sync } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { channelResets, discoverySessions, pluginHealth } from 'sync-host'
import { createHostChannels } from 'sync-host'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest, Server as HttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NodeHost } from './nodeHost.js'
import type { ILookupPlugin, IShowControlPlugin, PluginContext } from 'shared-types'

// The activate-hardware route (below) reaches real createPluginSync/createMidiWatcher through
// workspaceHardwareController.ts - mocked here so activating a workspace in a test never tries
// real database network calls or real MIDI port enumeration on whatever machine runs the suite.
vi.mock('./plugins/pluginSync.js', () => ({
  createPluginSync: vi.fn(() => ({ stop: vi.fn(), syncOnce: vi.fn(), writeHeartbeat: vi.fn() })),
}))
vi.mock('./midiWatcher.js', () => ({
  createMidiWatcher: vi.fn(() => ({ stop: vi.fn() })),
}))
import {
  __resetDeviceInfoStoreForTests,
  getSnapshot as getDeviceInfoSnapshot,
  setEntry as setDeviceInfoEntry,
} from './deviceInfoStore.js'
import { buildApp } from './index.js'
import { memoryDatabaseHost } from './test/memoryDatabases.js'
import { LookupError } from './plugins/lookupError.js'
const { __resetHealthStoreForTests, __resetDiscoverySessionStoreForTests } = channelResets
const getDiscoverySnapshot = discoverySessions.getSnapshot
const showStatePush = { subscribe: (band: string, fn: (event: unknown) => void) => createHostChannels({ presence: presence(), readBandDocs: async () => [] }).subscribe('show-state', band, fn as never) }
const { getSnapshot, setEntry } = pluginHealth
import { __resetPresenceStoreForTests, presence } from './presenceStore.js'

const getPresenceSnapshot = (workspaceId: string) => presence().snapshot(workspaceId)
import { recordDeletedWorkspace } from './provisioningAuth.js'

function testContext(): PluginContext {
  return { log: { info: vi.fn(), error: vi.fn() } }
}

function fakeShowControlPlugin(overrides: Partial<IShowControlPlugin> = {}): IShowControlPlugin {
  return {
    name: 'fake-mixer',
    version: '0.0.1',
    capabilities: [],
    init: vi.fn(),
    trigger: vi.fn(async () => ({ status: 'ok' as const, data: { volume: 5 } })),
    ...overrides,
  }
}

function fakeLookupPlugin(overrides: Partial<ILookupPlugin> = {}): ILookupPlugin {
  return {
    name: 'fake-lookup',
    version: '0.0.1',
    capabilities: [],
    init: vi.fn(),
    search: vi.fn(async (query: string) => [{ id: '1', title: `Result for ${query}` }]),
    fetchDetail: vi.fn(async (resultId: string) => ({ chordProContent: `content for ${resultId}` })),
    ...overrides,
  }
}

/** A device login of a band as the band's database returns it - what a login on the admin routes is checked against
 * (#960). The password every test sends for a good login is `correct-pw`. */
function accountDoc(name: string, roles: string[], password = 'correct-pw') {
  const salt = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
  return { _id: `account:${name}`, _rev: '1-a', name, roles, iterations: 1000, salt, derived_key: pbkdf2Sync(password, salt, 1000, 32, 'sha256').toString('hex'), pbkdf2_prf: 'sha256' }
}

/** The host's databases for the app under test: a fresh, empty database host in this process for every app (#964 cleanup). */
let dbHost = memoryDatabaseHost()
const testApp = () => {
  dbHost = memoryDatabaseHost()
  return buildApp({ database: dbHost })
}
/** A band database with these documents (a `_rev` in them is dropped - the database gives its own). */
async function seed(workspaceId: string, docs: Array<Record<string, unknown>> = []) {
  const name = `stageboard-${workspaceId}`
  await dbHost.databases.create(name)
  const db = (await dbHost.databases.open(name))!
  for (const { _rev, ...doc } of docs) {
    void _rev
    await db.put(doc as { _id: string })
  }
  return db
}
const adminAccount = () => accountDoc('stageboard-band-a-p1', ['member', 'admin'])

describe('the laptop answers through the host pipeline (#964 step 2)', () => {
  it('answers a path no route has with the pipeline\'s 404, a HEAD like the GET, and a stream it does not relay with 501', async () => {
    const { app } = await testApp()
    await seed('band-a')
    const missing = await app.inject({ method: 'GET', url: '/no/such/route' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toEqual({ error: 'not_found', reason: 'Not a route of this host.' })
    expect((await app.inject({ method: 'HEAD', url: '/time' })).statusCode).toBe(200)
    // A band database is behind the guard first.
    expect((await app.inject({ method: 'GET', url: '/db/stageboard-band-a/' })).statusCode).toBe(401)
    await app.close()
  })
})

describe('host routes', () => {
  let app: NodeHost
  let registry: Awaited<ReturnType<typeof buildApp>>['registry']
  let lookupRegistry: Awaited<ReturnType<typeof buildApp>>['lookupRegistry']

  beforeEach(async () => {
    ;({ app, registry, lookupRegistry } = await testApp())
  })

  afterEach(async () => {
    await app.close()
  })

  describe('GET /health', () => {
    it('returns ok', async () => {
      const response = await app.inject({ method: 'GET', url: '/health' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ status: 'ok' })
    })
  })

  describe('GET /time', () => {
    it('returns the server clock, close to Date.now()', async () => {
      const before = Date.now()
      const response = await app.inject({ method: 'GET', url: '/time' })
      const after = Date.now()

      expect(response.statusCode).toBe(200)
      const { serverTime } = response.json() as { serverTime: number }
      expect(serverTime).toBeGreaterThanOrEqual(before)
      expect(serverTime).toBeLessThanOrEqual(after)
    })

    it('announces the epoch it was started with, from STAGEBOARD_HOST_EPOCH', async () => {
      process.env.STAGEBOARD_HOST_EPOCH = '3'
      const { app: other } = await testApp()
      try {
        const { epoch } = (await other.inject({ method: 'GET', url: '/time' })).json() as { epoch: number }
        expect(epoch).toBe(3)
      } finally {
        delete process.env.STAGEBOARD_HOST_EPOCH
        await other.close()
      }
    })

    it('says it is the band host now - a host with no host list is (#938)', async () => {
      const { active } = (await app.inject({ method: 'GET', url: '/time' })).json() as { active: boolean }
      expect(active).toBe(true)
    })

    it('also announces which host answers and its epoch (#910)', async () => {
      const response = await app.inject({ method: 'GET', url: '/time' })
      const { hostId, epoch } = response.json() as { hostId: string; epoch: number }
      expect(hostId.length).toBeGreaterThan(0)
      expect(epoch).toBe(1)
    })
  })

  describe('host lease routes (#918)', () => {
    it('GET /host/lease-status is null while no lease has arrived', async () => {
      const response = await app.inject({ method: 'GET', url: '/host/lease-status' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ lease: null, clockOffsetMs: null, active: false, epoch: 1 })
    })

    it('POST /host/lease ignores what is not a signed lease, without an error', async () => {
      for (const payload of [{}, { lease: { hostId: 'x' }, sig: 'zz' }, 'nonsense']) {
        const response = await app.inject({ method: 'POST', url: '/host/lease', payload: payload as object })
        expect(response.statusCode).toBe(200)
        expect(response.json()).toEqual({ accepted: false, epoch: 1, active: false })
      }
    })
  })

  describe('POST /host/join-band-invite (#945)', () => {
    it('refuses an invite that is not for this host, or that is not an invite at all', async () => {
      const bad = await app.inject({
        method: 'POST', url: '/host/join-band-invite',
        payload: { workspaceId: 'band-a', accessCode: '12345678', primaryUrl: 'https://10.0.0.1:8443', targetHostId: 'another', sentAt: 1 },
      })
      expect([400, 502]).toContain(bad.statusCode)
      expect((await app.inject({ method: 'POST', url: '/host/join-band-invite', payload: {} })).statusCode).toBe(400)
    })
  })

  describe('GET /host/look-up (#945)', () => {
    it('needs an https address to ask', async () => {
      expect((await app.inject({ method: 'GET', url: '/host/look-up' })).statusCode).toBe(400)
      expect((await app.inject({ method: 'GET', url: '/host/look-up?address=http://10.0.0.2' })).statusCode).toBe(400)
    })

    it('answers 502 for an address that is not a Host', async () => {
      // Nothing listens there: the lookup must end, not hang (it answers on connection refusal).
      const response = await app.inject({ method: 'GET', url: '/host/look-up?address=https://127.0.0.1:1' })
      expect(response.statusCode).toBe(502)
    })
  })

  describe('POST /host/join-band (#933)', () => {
    it('is for the host machine itself: a request from another machine is refused and does nothing', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/host/join-band',
        remoteAddress: '203.0.113.7',
        payload: { workspaceId: 'band-a', accessCode: '12345678', primaryUrl: 'https://10.0.0.1:8443' },
      })
      expect(response.statusCode).toBe(403)
    })

    it('answers 400 to a request that is not a good one, from the host machine', async () => {
      const response = await app.inject({ method: 'POST', url: '/host/join-band', payload: { workspaceId: 'band-a' } })
      expect(response.statusCode).toBe(400)
    })
  })

  describe('POST /host/take-over and /host/hand-back (#943)', () => {
    for (const path of ['/host/take-over', '/host/hand-back']) {
      it(`${path}: a request without the admin's login is a 400, and nobody else gets in (403)`, async () => {
        expect((await app.inject({ method: 'POST', url: path, payload: {} })).statusCode).toBe(400)
        const refused = await app.inject({ method: 'POST', url: path, payload: { adminUsername: 'stageboard-leasetest-x~y', adminPassword: 'nope' } })
        expect([403, 409]).toContain(refused.statusCode)
      })
    }

    it('says "no band" (409) instead of acting when this host serves none', async () => {
      const response = await app.inject({ method: 'POST', url: '/host/take-over', payload: { adminUsername: 'stageboard-leasetest-x~y', adminPassword: 'nope' } })
      expect(response.statusCode).toBe(409)
    })
  })

  describe('POST /host/replication-account (#919)', () => {
    it('gives nothing to what is not a good signed request - an empty 403, no account', async () => {
      for (const payload of [{}, { request: { hostId: 'x', sentAt: 1 }, sig: 'zz' }, 'nonsense']) {
        const response = await app.inject({ method: 'POST', url: '/host/replication-account', payload: payload as object })
        expect(response.statusCode).toBe(403)
        expect(response.json()).toEqual({})
      }
    })
  })

  describe('GET /host/backup-status (#363)', () => {
    let stateDir: string

    beforeEach(() => {
      stateDir = mkdtempSync(join(tmpdir(), 'stageboard-backup-status-test-'))
      process.env.STAGEBOARD_STATE_DIR = stateDir
    })

    afterEach(() => {
      delete process.env.STAGEBOARD_STATE_DIR
      rmSync(stateDir, { recursive: true, force: true })
    })

    it('answers null while no backup has ever run', async () => {
      const response = await app.inject({ method: 'GET', url: '/host/backup-status' })
      expect(response.statusCode).toBe(200)
      expect(response.body).toBe('null')
    })
  })

  describe('POST /host/backup/* (#363)', () => {
    it('refuses without a valid request or without a band active on this server', async () => {
      const bad = await app.inject({ method: 'POST', url: '/host/backup/overview', payload: {} })
      expect(bad.statusCode).toBe(400)
      const noBand = await app.inject({ method: 'POST', url: '/host/backup/save', payload: { adminUsername: 'a', adminPassword: 'b', target: { id: 'x', name: 'X', kind: 'folder', path: '/media/x', keep: 3, dailyAt: null, onPlugIn: true, enabled: true } } })
      expect([403, 409]).toContain(noBand.statusCode)
    })
  })

  describe('latency calibration routes (#491)', () => {
    it('rejects a click count outside 6-24', async () => {
      const response = await app.inject({ method: 'POST', url: '/calibration/runs', payload: { count: 3 } })
      expect(response.statusCode).toBe(400)
    })

    it('answers 404 for an unknown run', async () => {
      const response = await app.inject({ method: 'GET', url: '/calibration/runs/nope' })
      expect(response.statusCode).toBe(404)
    })
  })

  describe('add-ons from repositories (#852)', () => {
    it('serves only plain add-on files and the kept manifest, never a path out of the folder', async () => {
      expect((await app.inject({ method: 'GET', url: '/addons/nux-mg30/0.1.0/..%2F..%2Fsecret' })).statusCode).toBe(400)
      expect((await app.inject({ method: 'GET', url: '/addons/..%2F..%2Fetc/0.1.0/stageboard-addon.json' })).statusCode).toBe(400)
      // The kept manifest is read from here by every device (one contract, #964) - none kept for this version.
      expect((await app.inject({ method: 'GET', url: '/addons/nux-mg30/0.1.0/stageboard-addon.json' })).statusCode).toBe(404)
      expect((await app.inject({ method: 'GET', url: '/addons/nux-mg30/9.9.9/client.js' })).statusCode).toBe(404)
    })

    it('preview and install only for an admin of the band', async () => {
      const body = { repository: 'github.com/someone/stageboard-addon-x', expectedVersion: '1.0.0' }
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/addons/preview', payload: body })).statusCode).toBe(403)
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/addons/install', payload: body })).statusCode).toBe(403)
    })
  })

  describe('GET /host/info', () => {
    afterEach(() => {
      delete process.env.LAN_IP
      delete process.env.MDNS_HOSTNAME
    })

    it('reports the port it listens on (#896)', async () => {
      const before = process.env.PORT
      process.env.PORT = '8443'
      try {
        const response = await app.inject({ method: 'GET', url: '/host/info' })
        expect(response.json()).toMatchObject({ port: 8443 })
      } finally {
        if (before === undefined) delete process.env.PORT
        else process.env.PORT = before
      }
    })

    it('reports the LAN_IP override when set', async () => {
      process.env.LAN_IP = '10.1.2.3'
      const response = await app.inject({ method: 'GET', url: '/host/info' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ lanIp: '10.1.2.3' })
    })

    it('falls back to a detected address or null, never throwing, with no LAN_IP set', async () => {
      const response = await app.inject({ method: 'GET', url: '/host/info' })
      expect(response.statusCode).toBe(200)
      const { lanIp } = response.json() as { lanIp: string | null }
      expect(lanIp === null || typeof lanIp === 'string').toBe(true)
    })

    it('defaults hostname to stageboard.local', async () => {
      const response = await app.inject({ method: 'GET', url: '/host/info' })
      expect(response.json()).toMatchObject({ hostname: 'stageboard.local' })
    })

    it('reports the MDNS_HOSTNAME override when set', async () => {
      process.env.MDNS_HOSTNAME = 'my-band.local'
      const response = await app.inject({ method: 'GET', url: '/host/info' })
      expect(response.json()).toMatchObject({ hostname: 'my-band.local' })
    })
  })

  describe('GET /plugins', () => {
    it('lists registered show-control plugins', async () => {
      await registry.register(fakeShowControlPlugin(), testContext())
      const response = await app.inject({ method: 'GET', url: '/plugins' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual([{ name: 'fake-mixer', version: '0.0.1', capabilities: [] }])
    })
  })

  describe('POST /plugins/:name/trigger', () => {
    it('returns 400 for a body that fails schema validation', async () => {
      const response = await app.inject({ method: 'POST', url: '/plugins/fake-mixer/trigger', payload: {} })
      expect(response.statusCode).toBe(400)
      expect(response.json().status).toBe('error')
    })

    it('returns 404 for an unregistered plugin name', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/plugins/unknown/trigger',
        payload: { type: 'set_volume' },
      })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ status: 'error', message: 'Unknown plugin: unknown' })
    })

    it('routes a valid trigger to the matching plugin and returns its result', async () => {
      const trigger = vi.fn(async () => ({ status: 'ok' as const, data: { volume: 7 } }))
      await registry.register(fakeShowControlPlugin({ trigger }), testContext())

      const response = await app.inject({
        method: 'POST',
        url: '/plugins/fake-mixer/trigger',
        payload: { type: 'set_volume', payload: { volume: 7 } },
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ status: 'ok', data: { volume: 7 } })
      expect(trigger).toHaveBeenCalledWith({ type: 'set_volume', payload: { volume: 7 } })
    })

    it('fires immediately, with no scheduledAt in the body', async () => {
      const trigger = vi.fn(async () => ({ status: 'ok' as const }))
      await registry.register(fakeShowControlPlugin({ trigger }), testContext())

      const before = Date.now()
      await app.inject({ method: 'POST', url: '/plugins/fake-mixer/trigger', payload: { type: 'flash' } })
      expect(Date.now() - before).toBeLessThan(50)
    })

    it('delays firing until a future scheduledAt, and strips it before calling the plugin', async () => {
      const trigger = vi.fn(async () => ({ status: 'ok' as const }))
      await registry.register(fakeShowControlPlugin({ trigger }), testContext())

      const scheduledAt = Date.now() + 60
      const before = Date.now()
      const response = await app.inject({
        method: 'POST',
        url: '/plugins/fake-mixer/trigger',
        payload: { type: 'flash', scheduledAt },
      })

      expect(response.statusCode).toBe(200)
      expect(Date.now() - before).toBeGreaterThanOrEqual(55)
      expect(trigger).toHaveBeenCalledWith({ type: 'flash' })
    })

    it('fires immediately for a scheduledAt already in the past', async () => {
      const trigger = vi.fn(async () => ({ status: 'ok' as const }))
      await registry.register(fakeShowControlPlugin({ trigger }), testContext())

      const before = Date.now()
      await app.inject({
        method: 'POST',
        url: '/plugins/fake-mixer/trigger',
        payload: { type: 'flash', scheduledAt: Date.now() - 1000 },
      })
      expect(Date.now() - before).toBeLessThan(50)
    })
  })

  describe('GET /lookup/:provider/search', () => {
    it('returns 400 when the query parameter is missing', async () => {
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/search' })
      expect(response.statusCode).toBe(400)
    })

    it('returns 404 for an unregistered provider', async () => {
      const response = await app.inject({ method: 'GET', url: '/lookup/unknown/search?q=wonderwall' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toEqual({ status: 'error', message: 'Unknown provider: unknown' })
    })

    it('returns search results from the matching provider', async () => {
      await lookupRegistry.register(fakeLookupPlugin(), testContext())
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/search?q=wonderwall' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual([{ id: '1', title: 'Result for wonderwall' }])
    })

    it('returns 502 when the provider throws', async () => {
      await lookupRegistry.register(
        fakeLookupPlugin({
          search: vi.fn(async () => {
            throw new Error('upstream is down')
          }),
        }),
        testContext(),
      )
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/search?q=wonderwall' })
      expect(response.statusCode).toBe(502)
      expect(response.json()).toEqual({ status: 'error', code: 'failed', message: 'upstream is down' })
    })

    it("passes a plugin's actionable LookupError on with its code (#15)", async () => {
      await lookupRegistry.register(
        fakeLookupPlugin({
          search: vi.fn(async () => {
            throw new LookupError('blocked', 'Ultimate Guitar hat die Anfrage als Bot blockiert.')
          }),
        }),
        testContext(),
      )
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/search?q=wonderwall' })
      expect(response.statusCode).toBe(502)
      expect(response.json()).toEqual({ status: 'error', code: 'blocked', message: 'Ultimate Guitar hat die Anfrage als Bot blockiert.' })
    })
  })

  describe('Ultimate Guitar lookup only for a band with its add-on (#546)', () => {
    const ug = () => fakeLookupPlugin({ name: 'ultimate-guitar-import' })

    it('refuses without a band, and for a band without the add-on - the provider is never asked', async () => {
      const plugin = ug()
      await lookupRegistry.register(plugin, testContext())
      const noBand = await app.inject({ method: 'GET', url: '/lookup/ultimate-guitar-import/search?q=wonderwall' })
      expect(noBand.statusCode).toBe(403)
      await seed('band-a')
      const notInstalled = await app.inject({ method: 'GET', url: '/lookup/ultimate-guitar-import/detail?resultId=1&workspace=band-a' })
      expect(notInstalled.statusCode).toBe(403)
      expect(notInstalled.json().message).toContain('Ultimate Guitar Import')
      expect(plugin.search).not.toHaveBeenCalled()
      expect(plugin.fetchDetail).not.toHaveBeenCalled()
    })

    it('answers a band that installed it', async () => {
      await lookupRegistry.register(ug(), testContext())
      await seed('band-a', [{ _id: 'plugins:ultimate-guitar-import', id: 'ultimate-guitar-import', name: 'Ultimate Guitar Import', version: '0.0.1', enabled: true, runtime: 'host', installedAt: 1, capabilities: ['chord-import'], transports: [], hardwareIds: [] }])
      const response = await app.inject({ method: 'GET', url: '/lookup/ultimate-guitar-import/search?q=wonderwall&workspace=band-a' })
      expect(response.statusCode).toBe(200)
    })
  })

  describe('POST /addons/:id/methods/:method (docs/32, #964)', () => {
    const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as never })

    it('400 without a valid band, 404 for an add-on this host does not have', async () => {
      expect((await post('/addons/youtube-download/methods/search')).statusCode).toBe(400)
      expect((await post('/addons/youtube-download/methods/search?workspace=../x')).statusCode).toBe(400)
      const unknown = await post('/addons/no-such-addon/methods/search?workspace=band-a')
      expect(unknown.statusCode).toBe(404)
      expect(unknown.json()).toMatchObject({ ok: false, error: { code: 'addon.unknown' } })
    })

    it('403 for a band that did not install the add-on, naming it - the add-on is not started', async () => {
      await seed('band-a')
      const response = await post('/addons/youtube-download/methods/search?workspace=band-a', { query: 'x' })
      expect(response.statusCode).toBe(403)
      expect(response.json()).toMatchObject({ messageCode: 'addon.notInstalled', messageParams: { addon: 'youtube-download' } })
    })

    it('a method the add-on did not offer to devices is refused with 403 - OSC send, stem separation, fetching audio - and the add-on is never asked', async () => {
      for (const [id, method] of [['osc', 'send'], ['stem-separation', 'separate'], ['youtube-download', 'fetchAudio'], ['piper-speech', 'speak']] as const) {
        const response = await post(`/addons/${id}/methods/${method}?workspace=band-a`, { address: '/x', host: '10.0.0.9', port: 7000 })
        expect(response.statusCode, `${id}.${method}`).toBe(403)
        expect(response.json()).toMatchObject({ ok: false, error: { code: 'method.not-callable' } })
      }
    })

    it('for a band that installed it, the add-on answers a method it offered - a bad body comes back as the contract\'s error, an undeclared method is refused before the add-on', async () => {
      await seed('band-a', [{ _id: 'plugins:youtube-download', id: 'youtube-download', name: 'YouTube', version: '1.0.0', enabled: true, runtime: 'host', installedAt: 1, capabilities: [], source: 'builtin' }])
      expect((await post('/addons/youtube-download/methods/format-disk?workspace=band-a')).json()).toMatchObject({ ok: false, error: { code: 'method.not-callable' } })
      expect((await post('/addons/youtube-download/methods/search?workspace=band-a', { query: '' })).json()).toMatchObject({ ok: false, error: { code: 'method.input' } })
    })
  })

  describe('GET /lookup/:provider/detail', () => {
    it('returns 400 when resultId is missing', async () => {
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/detail' })
      expect(response.statusCode).toBe(400)
    })

    it('returns 404 for an unregistered provider', async () => {
      const response = await app.inject({ method: 'GET', url: '/lookup/unknown/detail?resultId=1' })
      expect(response.statusCode).toBe(404)
    })

    it('returns the detail record from the matching provider', async () => {
      await lookupRegistry.register(fakeLookupPlugin(), testContext())
      const response = await app.inject({ method: 'GET', url: '/lookup/fake-lookup/detail?resultId=result-1' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ chordProContent: 'content for result-1' })
    })
  })

  describe('Audio tracks', () => {
    let storageDir: string

    beforeEach(() => {
      storageDir = mkdtempSync(join(tmpdir(), 'stageboard-audio-test-'))
      process.env.AUDIO_STORAGE_DIR = storageDir
    })

    afterEach(() => {
      delete process.env.AUDIO_STORAGE_DIR
      rmSync(storageDir, { recursive: true, force: true })
    })

    it('round-trips an uploaded track through PUT then GET', async () => {
      const bytes = Buffer.from('fake mp3 bytes')
      const put = await app.inject({
        method: 'PUT',
        url: '/audio/variant-1/track-1',
        headers: { 'content-type': 'audio/mpeg' },
        payload: bytes,
      })
      expect(put.statusCode).toBe(204)

      const get = await app.inject({ method: 'GET', url: '/audio/variant-1/track-1' })
      expect(get.statusCode).toBe(200)
      expect(get.rawPayload).toEqual(bytes)
    })

    it('returns 404 for a track that was never uploaded', async () => {
      const response = await app.inject({ method: 'GET', url: '/audio/variant-1/missing' })
      expect(response.statusCode).toBe(404)
    })

    it('deletes a track, after which GET 404s', async () => {
      await app.inject({
        method: 'PUT',
        url: '/audio/variant-1/track-1',
        headers: { 'content-type': 'audio/mpeg' },
        payload: Buffer.from('bytes'),
      })

      const del = await app.inject({ method: 'DELETE', url: '/audio/variant-1/track-1' })
      expect(del.statusCode).toBe(204)

      const get = await app.inject({ method: 'GET', url: '/audio/variant-1/track-1' })
      expect(get.statusCode).toBe(404)
    })

    it('deleting a track that was never uploaded is a no-op, not an error', async () => {
      const response = await app.inject({ method: 'DELETE', url: '/audio/variant-1/never-uploaded' })
      expect(response.statusCode).toBe(204)
    })

    it('rejects an id containing characters outside the safe filename charset', async () => {
      const response = await app.inject({ method: 'GET', url: '/audio/..%2Fetc/passwd' })
      expect(response.statusCode).toBe(400)
    })
  })

  describe('POST /plugin-health/:workspaceId/report', () => {
    beforeEach(async () => {
      __resetHealthStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    it('records the reported status with a server-stamped lastSeenAt', async () => {
      const before = Date.now()
      const response = await app.inject({
        method: 'POST',
        url: '/plugin-health/band-a/report',
        payload: { pluginName: 'generic-webmidi', status: 'online' },
      })

      expect(response.statusCode).toBe(204)
      const entry = getSnapshot('band-a').plugins['generic-webmidi']
      expect(entry.status).toBe('online')
      expect(entry.lastSeenAt).toBeGreaterThanOrEqual(before)
    })

    it('carries an optional message through', async () => {
      await app.inject({
        method: 'POST',
        url: '/plugin-health/band-a/report',
        payload: { pluginName: 'generic-webmidi', status: 'error', message: 'no MIDI device found' },
      })

      expect(getSnapshot('band-a').plugins['generic-webmidi'].message).toBe('no MIDI device found')
    })

    it('rejects a body missing required fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/plugin-health/band-a/report',
        payload: { status: 'online' },
      })
      expect(response.statusCode).toBe(400)
    })

    it('keeps reports scoped to their own workspace', async () => {
      await app.inject({
        method: 'POST',
        url: '/plugin-health/band-a/report',
        payload: { pluginName: 'generic-webmidi', status: 'online' },
      })
      expect(getSnapshot('band-b').plugins['generic-webmidi']).toBeUndefined()
    })
  })

  describe('GET /plugin-health/:workspaceId/stream', () => {
    beforeEach(async () => {
      __resetHealthStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    it('streams the current snapshot immediately, then pushes updates as they happen', async () => {
      await app.listen({ port: 0 })
      const address = app.server.address()
      if (typeof address !== 'object' || address === null) throw new Error('server has no address')

      // buildApp() only serves HTTPS when dev certs exist on disk (see index.ts) - present
      // locally (scripts/generate-dev-certs.sh), absent in CI, so this can't assume either
      // protocol and has to ask the actual running server which one it got. With certs, it's an
      // Http2SecureServer (#129's `http2: true`) - node:http2 doesn't export that class as an
      // importable value (only as a type), hence the constructor-name check instead of
      // `instanceof`. `httpsRequest` (Node's default https client, no ALPN 'h2' requested) still
      // works unchanged against it, since `allowHTTP1: true` means a client that doesn't ask for
      // h2 just gets HTTP/1.1. The default FRONTEND_ORIGIN's own scheme tracks the same check,
      // so the origin header below must match too.
      const isHttps = app.server instanceof HttpsServer || app.server.constructor.name === 'Http2SecureServer'
      const request = isHttps ? httpsRequest : httpRequest
      const origin = `${isHttps ? 'https' : 'http'}://localhost:5173`
      const req = request(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/plugin-health/band-a/stream',
          headers: { origin },
          rejectUnauthorized: false,
        },
        () => {},
      )
      req.end()

      const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        req.on('response', resolve)
        req.on('error', reject)
      })

      // CORS headers still apply even though the route bypasses Fastify's normal send path
      // (see index.ts's reply.hijack() comment) - this is the whole reason for copying them.
      expect(res.headers['content-type']).toBe('text/event-stream')
      expect(res.headers['access-control-allow-origin']).toBe(origin)

      const chunks = res[Symbol.asyncIterator]()

      const first = await chunks.next()
      expect(Buffer.from(first.value as Buffer).toString()).toBe('data: {"plugins":{}}\n\n')

      setEntry('band-a', 'mock-mixer', { status: 'online', lastSeenAt: 123 })

      const second = await chunks.next()
      expect(Buffer.from(second.value as Buffer).toString()).toBe(
        `data: ${JSON.stringify({ plugins: { 'mock-mixer': { status: 'online', lastSeenAt: 123 } } })}\n\n`,
      )

      req.destroy()
    })
  })

  describe('POST /workspaces/:workspaceId/presence/report', () => {
    beforeEach(async () => {
      __resetPresenceStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    it('records the reported profile with a server-stamped lastSeenAt', async () => {
      const before = Date.now()
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/presence/report',
        payload: { deviceId: 'device-1', profileId: 'p1' },
      })

      expect(response.statusCode).toBe(204)
      const entry = getPresenceSnapshot('band-a').devices['device-1']
      expect(entry.profileId).toBe('p1')
      expect(entry.lastSeenAt).toBeGreaterThanOrEqual(before)
    })

    it('rejects a body missing required fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/presence/report',
        payload: { deviceId: 'device-1' },
      })
      expect(response.statusCode).toBe(400)
    })

    it('keeps reports scoped to their own workspace', async () => {
      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/presence/report',
        payload: { deviceId: 'device-1', profileId: 'p1' },
      })
      expect(getPresenceSnapshot('band-b').devices['device-1']).toBeUndefined()
    })
  })

  describe('GET /workspaces/:workspaceId/presence/stream', () => {
    beforeEach(() => {
      __resetPresenceStoreForTests(() => 123)
    })

    it('streams the current snapshot immediately, then pushes updates as they happen', async () => {
      await app.listen({ port: 0 })
      const address = app.server.address()
      if (typeof address !== 'object' || address === null) throw new Error('server has no address')

      // See the plugin-health stream test above for why this isn't a plain `instanceof` check.
      const isHttps = app.server instanceof HttpsServer || app.server.constructor.name === 'Http2SecureServer'
      const request = isHttps ? httpsRequest : httpRequest
      const req = request(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/workspaces/band-a/presence/stream',
          headers: { origin: 'http://localhost:5173' },
          rejectUnauthorized: false,
        },
        () => {},
      )
      req.end()

      const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        req.on('response', resolve)
        req.on('error', reject)
      })

      expect(res.headers['content-type']).toBe('text/event-stream')

      const chunks = res[Symbol.asyncIterator]()

      const first = await chunks.next()
      expect(Buffer.from(first.value as Buffer).toString()).toBe('data: {"devices":{}}\n\n')

      presence().setEntry('band-a', 'device-1', 'p1') // stamped 123 by the clock this describe resets the store with

      const second = await chunks.next()
      expect(Buffer.from(second.value as Buffer).toString()).toBe(
        `data: ${JSON.stringify({ devices: { 'device-1': { profileId: 'p1', lastSeenAt: 123 } } })}\n\n`,
      )

      req.destroy()
    })
  })

  describe('POST /workspaces/:workspaceId/device-info/report', () => {
    beforeEach(async () => {
      __resetDeviceInfoStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    it('records the reported info with a server-stamped ip and lastSeenAt', async () => {
      const before = Date.now()
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'iPad', environment: 'browser', syncStatus: 'idle' },
      })

      expect(response.statusCode).toBe(204)
      const entry = getDeviceInfoSnapshot('band-a').devices['device-1']
      expect(entry.os).toBe('iPad')
      expect(entry.environment).toBe('browser')
      expect(entry.syncStatus).toBe('idle')
      expect(entry.lastSeenAt).toBeGreaterThanOrEqual(before)
      expect(entry.ip.length).toBeGreaterThan(0)
      expect(entry.networkReachable).toBeNull()
      expect(entry.hostname).toBeNull()
    })

    it('preserves networkReachable/hostname from a prior pingLoop patch across a new report', async () => {
      setDeviceInfoEntry('band-a', 'device-1', {
        ip: '127.0.0.1',
        os: 'iPad',
        environment: 'browser',
        syncStatus: 'idle',
        lastSeenAt: 1,
        networkReachable: true,
        hostname: 'ipad.local',
      })

      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'iPad', environment: 'browser', syncStatus: 'syncing' },
      })

      const entry = getDeviceInfoSnapshot('band-a').devices['device-1']
      expect(entry.networkReachable).toBe(true)
      expect(entry.hostname).toBe('ipad.local')
      expect(entry.syncStatus).toBe('syncing')
    })

    it('passes the audio output health and the device condition through', async () => {
      const vitals = { level: 'error', issues: ['audioMissing', 'memoryTight'], memAvailMb: 250, audioClockPct: -0.5, stallsPerMin: 3, uptimeMin: 1050 }
      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'Android', environment: 'native', syncStatus: 'idle', audioOutput: { path: 'webview', delayMs: null, missingMs: 0, jumps: 0, leadMinMs: null, fellBack: true }, vitals },
      })
      const entry = getDeviceInfoSnapshot('band-a').devices['device-1']
      expect(entry.audioOutput?.fellBack).toBe(true)
      expect(entry.vitals).toEqual(vitals)
    })

    it('passes the Play lead a device needed through (2026-11-06)', async () => {
      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'Android', environment: 'native', syncStatus: 'idle', leadNeededMs: 943 },
      })
      expect(getDeviceInfoSnapshot('band-a').devices['device-1'].leadNeededMs).toBe(943)
    })

    it('passes battery, MIDI outputs, silenced sources and foreground through for the map check (#747, #815)', async () => {
      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'Android', environment: 'native', syncStatus: 'idle', battery: { pct: 17, charging: false }, midiOutputs: ['Kemper Player'], silenced: ['click'], foreground: false },
      })
      const entry = getDeviceInfoSnapshot('band-a').devices['device-1']
      expect(entry.battery).toEqual({ pct: 17, charging: false })
      expect(entry.midiOutputs).toEqual(['Kemper Player'])
      expect(entry.silenced).toEqual(['click'])
      // Minimised at that report (#815).
      expect(entry.foreground).toBe(false)
      // An older app sends none of them.
      await app.inject({ method: 'POST', url: '/workspaces/band-a/device-info/report', payload: { deviceId: 'device-2', os: 'Android', environment: 'native', syncStatus: 'idle' } })
      expect(getDeviceInfoSnapshot('band-a').devices['device-2']).toMatchObject({ battery: null, midiOutputs: null, silenced: null, foreground: null })
    })

    it('rejects a body missing required fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1' },
      })
      expect(response.statusCode).toBe(400)
    })

    it('keeps reports scoped to their own workspace', async () => {
      await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/device-info/report',
        payload: { deviceId: 'device-1', os: 'iPad', environment: 'browser', syncStatus: 'idle' },
      })
      expect(getDeviceInfoSnapshot('band-b').devices['device-1']).toBeUndefined()
    })
  })

  describe('GET /workspaces/:workspaceId/device-info', () => {
    beforeEach(async () => {
      __resetDeviceInfoStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    it('returns an empty snapshot when nothing has reported yet', async () => {
      const response = await app.inject({ method: 'GET', url: '/workspaces/band-a/device-info' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ devices: {}, collectingSince: expect.any(Number) })
    })

    it('returns the current snapshot, scoped to the requested workspace', async () => {
      const entry = {
        ip: '127.0.0.1',
        os: 'iPad',
        environment: 'browser' as const,
        syncStatus: 'idle' as const,
        lastSeenAt: 123,
        networkReachable: null,
        hostname: null,
      }
      setDeviceInfoEntry('band-a', 'device-1', entry)
      await seed('band-b')

      const response = await app.inject({ method: 'GET', url: '/workspaces/band-a/device-info' })
      expect(response.json()).toEqual({ devices: { 'device-1': entry }, collectingSince: expect.any(Number) })
      expect(await app.inject({ method: 'GET', url: '/workspaces/band-b/device-info' }).then((r) => r.json())).toEqual({ devices: {}, collectingSince: expect.any(Number) })
    })
  })

  describe('POST /workspaces/:workspaceId/devices/:deviceId/revoke', () => {
    const payload = (adminPassword: string) => ({ adminUsername: 'stageboard-band-a-p1', adminPassword, revoked: true })

    it('marks a device revoked, preserving its other fields', async () => {
      const db = await seed('band-a', [adminAccount(), { _id: 'devices:device-1', id: 'device-1', name: 'Marcos iPad', lastSeenAt: 100, firstSeenAt: 50, revoked: false }])
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/devices/device-1/revoke', payload: payload('correct-pw') })
      expect(response.statusCode).toBe(204)
      expect(await db.get('devices:device-1')).toMatchObject({ id: 'device-1', name: 'Marcos iPad', revoked: true, _rev: expect.stringMatching(/^2-/) })
    })

    it('returns 404 for a device that does not exist', async () => {
      await seed('band-a', [adminAccount()])
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/devices/unknown-device/revoke', payload: payload('correct-pw') })
      expect(response.statusCode).toBe(404)
    })

    it('returns 403 when the caller does not verify as an admin', async () => {
      await seed('band-a', [adminAccount()])
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/devices/device-1/revoke', payload: payload('wrong-pw') })
      expect(response.statusCode).toBe(403)
    })
  })

  it('master mode: only an admin of this band, never one of another band - even a real admin login of that other band', async () => {
    await seed('band-a')
    await seed('band-b', [accountDoc('stageboard-band-b-p1', ['member', 'admin'], '1234')])
    const response = await app.inject({
      method: 'POST',
      url: '/workspaces/band-a/master-mode',
      payload: { adminUsername: 'stageboard-band-b-p1', adminPassword: '1234', masterMode: 'account' },
    })
    expect(response.statusCode).toBe(403)
  })

  it('wrong admin logins lock the account on the /db proxy too - no unlimited PIN guessing (#396 review)', async () => {
    await seed('band-a')
    {
      for (let i = 0; i < 5; i++) {
        await app.inject({ method: 'POST', url: '/workspaces/band-a/master-mode', payload: { adminUsername: 'stageboard-band-a-p9', adminPassword: `${1000 + i}`, masterMode: 'account' } })
      }
      const response = await app.inject({
        method: 'GET',
        url: '/db/stageboard-band-a/_all_docs',
        headers: { authorization: `Basic ${Buffer.from('stageboard-band-a-p9:1005').toString('base64')}` },
      })
      expect(response.statusCode).toBe(429)
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0)
    }
  })

  it('the /db proxy refuses another band\'s account before the request reaches the database', async () => {
    await seed('band-a')
    const response = await app.inject({
      method: 'GET',
      url: '/db/stageboard-band-a/_all_docs',
      headers: { authorization: `Basic ${Buffer.from('stageboard-band-b-p1:pw').toString('base64')}` },
    })
    expect(response.statusCode).toBe(403)
  })

  describe('POST /workspaces/:workspaceId/devices/:deviceId/forget', () => {
    const payload = { adminUsername: 'stageboard-band-a-p1', adminPassword: 'correct-pw' }
    const device = (extra: object = {}) => ({ _id: 'devices:device-1', id: 'device-1', name: 'Altes Tablet', lastSeenAt: 100, revoked: false, ...extra })
    const forget = (deviceId = 'device-1') => app.inject({ method: 'POST', url: `/workspaces/band-a/devices/${deviceId}/forget`, payload })

    it('deletes an unused, unblocked device from the ledger', async () => {
      const db = await seed('band-a', [adminAccount(), device(), { _id: 'logical-devices:k', name: 'Kemper', executionTarget: 'other-device' }])
      expect((await forget()).statusCode).toBe(204)
      await expect(db.get('devices:device-1')).rejects.toMatchObject({ status: 404 })
    })

    it('a write in between is a conflict - read again, and a block set meanwhile is honoured (#426 review)', async () => {
      const db = await seed('band-a', [adminAccount(), device()])
      // Another device blocks it between the check and the delete: the delete conflicts, the check runs again and sees the block.
      const open = dbHost.databases.open
      let raced = false
      dbHost.databases.open = async (name) => {
        const store = await open(name)
        if (!store || raced || name !== 'stageboard-band-a') return store
        return new Proxy(store, {
          // The delete is a write of `_deleted: true` (sync-host's band rules, #964).
          get: (target, key) =>
            key === 'put'
              ? async (doc: { _deleted?: boolean }) => {
                  if (doc._deleted && !raced) {
                    raced = true
                    const current = await db.get('devices:device-1')
                    await db.put({ ...current, revoked: true })
                  }
                  return target.put(doc as never)
                }
              : Reflect.get(target, key, target),
        })
      }
      const response = await forget()
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ message: 'blocked' })
      expect(await db.get('devices:device-1')).toMatchObject({ revoked: true })
    })

    it('refuses a blocked device - deleting the entry would lift the block', async () => {
      await seed('band-a', [adminAccount(), device({ revoked: true })])
      const response = await forget()
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ message: 'blocked' })
    })

    it('refuses a device a hardware device runs on, and names it', async () => {
      await seed('band-a', [adminAccount(), device(), { _id: 'logical-devices:k', name: 'Kemper', executionTarget: 'device-1' }, { _id: 'logical-devices:c', name: 'Click', executionTarget: 'device-1' }])
      const response = await forget()
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ message: 'in-use', usedBy: expect.arrayContaining(['Kemper', 'Click']) })
    })

    it('returns 403 for a non-admin and 404 for an unknown device', async () => {
      await seed('band-a', [adminAccount()])
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/devices/device-1/forget', payload: { ...payload, adminPassword: 'wrong' } })).statusCode).toBe(403)
      expect((await forget('nope')).statusCode).toBe(404)
    })
  })

  describe('Discovery Mode routes', () => {
    beforeEach(async () => {
      __resetDiscoverySessionStoreForTests()
      await seed('band-a') // a band of this host - one it has no database for is answered 404
    })

    beforeEach(async () => {
      await seed('band-a')
    })

    it('start reads the workspace\'s plugins/logical devices and marks the session active', async () => {

      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/discovery/start',
        payload: { startedBy: 'marco' },
      })

      expect(response.statusCode).toBe(200)
      expect(getDiscoverySnapshot('band-a')).toMatchObject({ active: true, startedBy: 'marco' })
    })

    it('start defaults startedBy to null when the body omits it', async () => {

      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/discovery/start', payload: {} })

      expect(response.statusCode).toBe(200)
      expect(getDiscoverySnapshot('band-a').startedBy).toBeNull()
    })

    it('stop deactivates an active session', async () => {
      await app.inject({ method: 'POST', url: '/workspaces/band-a/discovery/start', payload: {} })

      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/discovery/stop' })

      expect(response.statusCode).toBe(200)
      expect(getDiscoverySnapshot('band-a').active).toBe(false)
    })

    it('candidates rejects a malformed body', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/discovery/candidates',
        payload: { reporterId: 'tablet-1' }, // missing `detected`
      })
      expect(response.statusCode).toBe(400)
    })

    it('candidates reports a device while the session is active (no session yet: silently ignored, not an error)', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/discovery/candidates',
        payload: { reporterId: 'tablet-1', detected: { kind: 'webmidi', portId: 'port-1', name: 'Kemper', manufacturer: '' } },
      })
      expect(response.statusCode).toBe(200)
      expect(getDiscoverySnapshot('band-a').candidates).toHaveLength(0)
    })

    it('triggered rejects a malformed body', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces/band-a/discovery/triggered',
        payload: { reporterId: 'tablet-1' }, // missing `hardwareKey`
      })
      expect(response.statusCode).toBe(400)
    })

    it('streams the current snapshot immediately, then pushes updates as they happen', async () => {
      await app.listen({ port: 0 })
      const address = app.server.address()
      if (typeof address !== 'object' || address === null) throw new Error('server has no address')

      // See the plugin-health stream test above for why this isn't a plain `instanceof` check.
      const isHttps = app.server instanceof HttpsServer || app.server.constructor.name === 'Http2SecureServer'
      const request = isHttps ? httpsRequest : httpRequest
      const req = request(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path: '/workspaces/band-a/discovery/stream',
          headers: { origin: 'http://localhost:5173' },
          rejectUnauthorized: false,
        },
        () => {},
      )
      req.end()

      const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        req.on('response', resolve)
        req.on('error', reject)
      })
      expect(res.headers['content-type']).toBe('text/event-stream')

      const chunks = res[Symbol.asyncIterator]()
      const first = await chunks.next()
      expect(Buffer.from(first.value as Buffer).toString()).toBe(
        `data: ${JSON.stringify({ active: false, startedAt: null, startedBy: null, candidates: [], identifying: null })}\n\n`,
      )

      await app.inject({ method: 'POST', url: '/workspaces/band-a/discovery/start', payload: { startedBy: 'marco' } })

      const second = await chunks.next()
      expect(JSON.parse(Buffer.from(second.value as Buffer).toString().slice('data: '.length))).toMatchObject({
        active: true,
        startedBy: 'marco',
      })

      req.destroy()
    })
  })

  describe('POST /workspaces', () => {
    it('provisions a new workspace (incl. its standing access code) and returns the founder\'s own personal credential', async () => {
      await seed('band-a')
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces',
        payload: { workspaceId: 'band-c', founderId: 'p1', workspaceName: 'Band C', deviceId: 'dev-1' },
      })

      expect(response.statusCode).toBe(201)
      const body = response.json()
      expect(body.username).toBe('stageboard-band-c-p1~dev-1')
      expect(typeof body.password).toBe('string')
      expect(await (await dbHost.databases.open('stageboard-band-c'))!.get('workspace:access')).toMatchObject({ name: 'Band C' })
    })

    it('a host that serves no band serves the first band founded on it; a later band never takes over (#1084)', async () => {
      expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: null })
      expect((await app.inject({ method: 'POST', url: '/workspaces', payload: { workspaceId: 'band-c', founderId: 'p1', workspaceName: 'Band C' } })).statusCode).toBe(201)
      expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-c' })
      expect((await app.inject({ method: 'POST', url: '/workspaces', payload: { workspaceId: 'band-d', founderId: 'p1', workspaceName: 'Band D' } })).statusCode).toBe(201)
      expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-c' })
    })

    it('returns 409 when the workspace is already provisioned', async () => {
      await seed('band-a')
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces',
        payload: { workspaceId: 'band-a', founderId: 'p1', workspaceName: 'Band A' },
      })
      expect(response.statusCode).toBe(409)
    })

    it('refuses a band id that extends another band id - its accounts would look like that band\'s', async () => {
      await seed('band-a')
      for (const workspaceId of ['band-a-evil', 'band']) {
        const response = await app.inject({ method: 'POST', url: '/workspaces', payload: { workspaceId, founderId: 'p1', workspaceName: 'X' } })
        expect(response.statusCode).toBe(400)
      }
    })

    it('returns 400 for a body that fails schema validation', async () => {
      const response = await app.inject({ method: 'POST', url: '/workspaces', payload: {} })
      expect(response.statusCode).toBe(400)
    })
  })

  describe('POST /workspaces - who may provision (#364)', () => {
    const fromLan = { remoteAddress: '192.168.178.50' }
    const payload = { workspaceId: 'band-new', founderId: 'p1', workspaceName: 'Neue Band' }
    const bands = async () => dbHost.databases.list()

    it('refuses a LAN request without an admin login once a band exists', async () => {
      await seed('band-a')
      const response = await app.inject({ method: 'POST', url: '/workspaces', payload, ...fromLan })
      expect(response.statusCode).toBe(403)
      expect(response.json().code).toBe('admin-required')
      expect(await bands()).toEqual(['stageboard-band-a']) // nothing provisioned
    })

    it('lets anyone found the first band on a fresh server', async () => {
      const response = await app.inject({ method: 'POST', url: '/workspaces', payload, ...fromLan })
      expect(response.statusCode).toBe(201)
    })

    it('accepts an admin of a band on this server', async () => {
      await seed('band-a', [adminAccount()])
      const response = await app.inject({
        method: 'POST',
        url: '/workspaces',
        payload: { ...payload, adminUsername: 'stageboard-band-a-p1', adminPassword: 'correct-pw' },
        ...fromLan,
      })
      expect(response.statusCode).toBe(201)
    })

    it('locks an admin account after 5 wrong logins - then even the right one is refused', async () => {
      await seed('band-a', [adminAccount()])
      const found = (adminPassword: string) =>
        app.inject({ method: 'POST', url: '/workspaces', payload: { ...payload, adminUsername: 'stageboard-band-a-p1', adminPassword }, ...fromLan })
      for (const pin of ['1000', '1001', '1002', '1003', '1004']) expect((await found(pin)).statusCode).toBe(403)
      expect((await found('correct-pw')).statusCode).toBe(403)
      expect(await bands()).toEqual(['stageboard-band-a'])
    })

    it('never provisions a deleted band again, not even from the server itself', async () => {
      recordDeletedWorkspace('band-gone')
      const response = await app.inject({ method: 'POST', url: '/workspaces', payload: { ...payload, workspaceId: 'band-gone' } })
      expect(response.statusCode).toBe(409)
      expect(response.json().code).toBe('deleted')
      expect(await bands()).toEqual([])
    })
  })

  describe('GET /workspaces (2026-09-01 WiFi-style redesign: the "which networks are in range" listing)', () => {
    it('lists every stageboard-* database with its display name, no auth required', async () => {
      await seed('band-a', [{ _id: 'workspace:access', code: '11111111', name: 'Band A' }])
      await seed('band-c', [{ _id: 'workspace:access', code: '22222222', name: 'Band C' }])

      const response = await app.inject({ method: 'GET', url: '/workspaces' })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual([
        { workspaceId: 'band-a', workspaceName: 'Band A' },
        { workspaceId: 'band-c', workspaceName: 'Band C' },
      ])
    })
  })

  describe('show-state push (#468)', () => {
    const basic = (username: string, password: string) => ({ authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` })
    const push = { deviceId: 'tablet-1', issuedAt: 1_000, patch: { playbackStatus: 'playing', playbackStartedAt: 1_400, playbackAccumulatedMs: 0 } }

    it('only takes pushes from a device signed in to this band', async () => {
      await seed('band-a', [accountDoc('stageboard-band-a-p9~d9', ['member'], 'pw')])
      const send = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/push', payload: push, headers })
      expect((await send({})).statusCode).toBe(401)
      expect((await send(basic('stageboard-band-b-p9~d9', 'pw'))).statusCode).toBe(401) // another band's device
      expect((await send(basic('stageboard-band-a-p9~d9', 'wrong'))).statusCode).toBe(401)
    })

    it('passes the change to every device of the band at once; a device removed meanwhile is refused at once', async () => {
      const db = await seed('band-a', [accountDoc('stageboard-band-a-p7~d7', ['member'], 'pw')])
      const received: unknown[] = []
      const other: unknown[] = []
      const off = showStatePush.subscribe('band-a', (event) => received.push(event))
      const offOther = showStatePush.subscribe('band-b', (event) => other.push(event))
      const headers = basic('stageboard-band-a-p7~d7', 'pw')
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/push', payload: push, headers })).statusCode).toBe(204)
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/push', payload: push, headers })).statusCode).toBe(204)
      // The login is remembered (no second PBKDF2), but it follows the account: once the account is gone, so is the device.
      const account = await db.get('account:stageboard-band-a-p7~d7')
      await db.remove(account)
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/push', payload: push, headers })).statusCode).toBe(401)
      expect(received).toEqual([push, push])
      expect(other).toEqual([])
      off()
      offOther()
    })

    it('rejects a malformed push and takes the arrival reports', async () => {
      await seed('band-a')
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/push', payload: { patch: {} } })).statusCode).toBe(400)
      const ack = { deviceId: 'tablet-2', issuedAt: 1_000, receivedAt: 1_035, via: 'push' }
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/ack', payload: ack })).statusCode).toBe(204)
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/show-state/ack', payload: { ...ack, via: 'mail' } })).statusCode).toBe(400)
    })
  })

  describe('POST /workspaces/:workspaceId/flash (#26)', () => {
    const basic = (username: string, password: string) => ({ authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` })
    const signedIn = basic('stageboard-band-a-p1~d1', 'pw')
    beforeEach(async () => {
      await seed('band-a', [accountDoc('stageboard-band-a-p1~d1', ['member'], 'pw')])
      await seed('band-b', [accountDoc('stageboard-band-b-p1~d1', ['member'], 'pw')])
    })

    it('only takes messages from a device signed in to this band', async () => {
      const send = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/workspaces/band-a/flash', payload: { text: 'VAMP' }, headers })
      expect((await send({})).statusCode).toBe(401)
      expect((await send(basic('stageboard-band-b-p1~d1', 'pw'))).statusCode).toBe(401) // another band's device, even with its right password
      expect((await send(basic('stageboard-band-a-p1~d1', 'wrong'))).statusCode).toBe(401) // wrong password
    })

    it('stores the message, returns it with id and time, and rejects empty text', async () => {
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/flash', payload: { text: '  VAMP  ', from: 'Caro' }, headers: signedIn })
      expect(response.statusCode).toBe(201)
      const flash = response.json()
      expect(flash).toMatchObject({ text: 'VAMP', from: 'Caro' })
      expect(typeof flash.id).toBe('string')
      expect(typeof flash.at).toBe('number')
      expect((await app.inject({ method: 'POST', url: '/workspaces/band-a/flash', payload: { text: '   ' } })).statusCode).toBe(400)
    })

    it('carries the recipients along, or none for everyone', async () => {
      const toOne = await app.inject({ method: 'POST', url: '/workspaces/band-a/flash', payload: { text: 'Gitarre stimmen', to: ['p2'] }, headers: signedIn })
      expect(toOne.json()).toMatchObject({ text: 'Gitarre stimmen', to: ['p2'] })
      const toAll = await app.inject({ method: 'POST', url: '/workspaces/band-a/flash', payload: { text: 'VAMP', to: [] }, headers: signedIn })
      expect(toAll.json().to).toBeUndefined()
    })
  })

  describe('POST /workspaces/:workspaceId/roster', () => {
    it('resolves the roster with the correct code, reporting isAdmin per member (no requiresPassword anymore - only admin entries ever need a code)', async () => {
      await seed('band-a', [
        { _id: 'workspace:access', code: '12345678', name: 'Band A' },
        { _id: 'profiles:p1', id: 'p1', name: 'Marco', stageRoles: ['admin'] },
        { _id: 'profiles:p2', id: 'p2', name: 'Chris' },
      ])

      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/roster', payload: { code: '12345678' } })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({
        workspaceId: 'band-a',
        workspaceName: 'Band A',
        members: [
          { profileId: 'p1', name: 'Marco', isAdmin: true },
          { profileId: 'p2', name: 'Chris', isAdmin: false },
        ],
      })
    })

    it('returns 403 for the wrong code', async () => {
      await seed('band-a', [{ _id: 'workspace:access', code: '12345678', name: 'Band A' }])
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/roster', payload: { code: 'wrong-code' } })
      expect(response.statusCode).toBe(403)
    })

    it('lazily creates a workspace\'s access code on first use, rather than erroring - the pre-existing-workspace backfill (any guessed code still correctly fails, since the real one was just generated)', async () => {
      const db = await seed('band-a')
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/roster', payload: { code: 'guessed' } })
      expect(response.statusCode).toBe(403)
      expect(await db.get('workspace:access')).toMatchObject({ code: expect.stringMatching(/^\d{8}$/) })
    })

    it('answers a band it has no database for like every host does (404, never a 500) - the band list is public anyway', async () => {
      const response = await app.inject({ method: 'POST', url: '/workspaces/no-such-band/roster', payload: { code: '12345678' } })
      expect(response.statusCode).toBe(404)
    })

    it('returns 400 for a body that fails schema validation', async () => {
      const response = await app.inject({ method: 'POST', url: '/workspaces/band-a/roster', payload: {} })
      expect(response.statusCode).toBe(400)
    })
  })

  describe('POST /workspaces/:workspaceId/access-code, .../rotate, .../name', () => {
    const access = { _id: 'workspace:access', code: '11111111', name: 'Band A' }
    const post = (path: string, payload: object) => app.inject({ method: 'POST', url: `/workspaces/band-a/${path}`, payload })
    const admin = (adminPassword = 'correct-pw') => ({ adminUsername: 'stageboard-band-a-p1', adminPassword })

    it('returns the current code without changing it, when the caller verifies as an admin', async () => {
      const db = await seed('band-a', [adminAccount(), access])
      const response = await post('access-code', admin())
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ code: '11111111' })
      expect((await db.get('workspace:access'))._rev).toMatch(/^1-/) // no write - just a read
    })

    it('rotates the code when the caller verifies as an admin', async () => {
      const db = await seed('band-a', [adminAccount(), access])
      const response = await post('access-code/rotate', admin())
      expect(response.statusCode).toBe(200)
      expect(response.json().code).toMatch(/^\d{8}$/)
      expect(await db.get('workspace:access')).toMatchObject({ code: response.json().code, name: 'Band A' })
    })

    it('renames the workspace when the caller verifies as an admin, keeping the existing access code (#58)', async () => {
      const db = await seed('band-a', [adminAccount(), access])
      expect((await post('name', { ...admin(), name: 'The Renamed Band' })).statusCode).toBe(200)
      expect(await db.get('workspace:access')).toMatchObject({ code: '11111111', name: 'The Renamed Band' })
    })

    it('returns 403 when the caller does not verify as an admin - nothing changes', async () => {
      const db = await seed('band-a', [adminAccount(), access])
      for (const [path, extra] of [['access-code', {}], ['access-code/rotate', {}], ['name', { name: 'X' }]] as const) {
        expect((await post(path, { ...admin('wrong-pw'), ...extra })).statusCode, path).toBe(403)
      }
      expect(await db.get('workspace:access')).toMatchObject({ code: '11111111', name: 'Band A' })
    })

    it('returns 400 for an empty name', async () => {
      expect((await post('name', { ...admin(), name: '' })).statusCode).toBe(400)
    })
  })

  describe('verify-admin-pin, activate-hardware and GET /host/active-workspace', () => {
    /** Routes the database calls by URL instead of by call order, so these tests don't depend on how
     * many round trips verifyAdminPin happens to make. `bands` maps a workspace id to its roster
     * (profileId -> isAdmin), its access code, and optionally each admin's own PIN. */
    /** The bands in the host's database: `bands` maps a workspace id to its roster (profileId -> isAdmin), its access code, and
     * optionally each admin's own PIN (kept as a verifier, `anchor:<profile>`). */
    async function stubDatabase(bands: Record<string, { roster: Record<string, boolean>; code: string; pins?: Record<string, string> }>) {
      for (const [workspaceId, band] of Object.entries(bands)) {
        await seed(workspaceId, [
          { _id: 'workspace:access', code: band.code, name: 'Band' },
          ...Object.entries(band.roster).map(([profileId, isAdmin]) => ({ _id: `profiles:${profileId}`, id: profileId, name: `Name ${profileId}`, stageRoles: isAdmin ? ['admin'] : ['instrumentalist'] })),
          ...Object.entries(band.pins ?? {}).map(([profileId, pin]) => ({ ...accountDoc('x', [], pin), _id: `anchor:${profileId}`, profileId })),
        ])
      }
    }

    const bandA = { roster: { p1: true, p2: false }, code: '11112222', pins: { p1: '4242' } }
    const bandB = { roster: { q1: true }, code: '33334444' }

    const activate = (workspaceId: string, payload: unknown) =>
      app.inject({ method: 'POST', url: `/workspaces/${workspaceId}/activate-hardware`, payload: payload as never })

    let stateDir: string

    beforeEach(() => {
      stateDir = mkdtempSync(join(tmpdir(), 'stageboard-active-workspace-route-test-'))
      process.env.STAGEBOARD_STATE_DIR = stateDir
      // This host's owner has allowed bands to take over the hardware (#1116) - the permission itself is tested below.
      writeFileSync(join(stateDir, 'hardware-switch.json'), JSON.stringify({ bandsMayTake: true }))
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      delete process.env.STAGEBOARD_STATE_DIR
      rmSync(stateDir, { recursive: true, force: true })
    })

    describe('temporary lockout after wrong PINs', () => {
      const bandC = { roster: { p1: true, p3: true }, code: '55556666', pins: { p1: '4242', p3: '5353' } }
      const verify = (workspaceId: string, profileId: string, pin: string) =>
        app.inject({ method: 'POST', url: `/workspaces/${workspaceId}/verify-admin-pin`, payload: { profileId, pin } })
      const wrong = async (n: number, workspaceId = 'band-c', profileId = 'p1') => {
        for (let i = 0; i < n; i++) expect((await verify(workspaceId, profileId, '0000')).statusCode).toBe(403)
      }

      afterEach(() => {
        vi.useRealTimers()
      })

      it('locks an admin after 5 wrong PINs - even the right PIN is refused, with how long to wait', async () => {
        await stubDatabase({ 'band-c': bandC })
        await wrong(5)

        const locked = await verify('band-c', 'p1', '4242')

        expect(locked.statusCode).toBe(429)
        expect(Number(locked.headers['retry-after'])).toBeGreaterThan(290)
        expect(Number(locked.headers['retry-after'])).toBeLessThanOrEqual(300)
        expect(locked.json()).toMatchObject({ status: 'error', retryAfterSeconds: Number(locked.headers['retry-after']) })
      })

      it('only for a dedicated time: the lock lifts by itself and the right PIN works again', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        await stubDatabase({ 'band-c': bandC })
        await wrong(5)
        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(429)

        vi.setSystemTime(Date.now() + 5 * 60_000 + 1000)

        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(200)
      })

      it('after the lock ends the full budget is back, not a single strike', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        await stubDatabase({ 'band-c': bandC })
        await wrong(5)
        vi.setSystemTime(Date.now() + 5 * 60_000 + 1000)

        await wrong(4)

        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(200)
      })

      it('a correct PIN resets the count', async () => {
        await stubDatabase({ 'band-c': bandC })
        await wrong(4)
        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(200)

        await wrong(4)

        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(200)
      })

      it('locks one admin, not the band - another admin of the same band still works', async () => {
        await stubDatabase({ 'band-c': bandC })
        await wrong(5)

        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(429)
        expect((await verify('band-c', 'p3', '5353')).statusCode).toBe(200)
      })

      it('verify-admin-pin and activate-hardware share one budget, so neither is a way around the other', async () => {
        await stubDatabase({ 'band-c': bandC })
        await wrong(3)
        for (let i = 0; i < 2; i++) {
          expect((await activate('band-c', { opening: { profileId: 'p1', pin: '0000' } })).statusCode).toBe(403)
        }

        expect((await verify('band-c', 'p1', '4242')).statusCode).toBe(429)
      })

      it('activate-hardware refuses a locked opening admin even with the right PIN, activating nothing', async () => {
        await stubDatabase({ 'band-c': bandC })
        await wrong(5)

        const response = await activate('band-c', { opening: { profileId: 'p1', pin: '4242' } })

        expect(response.statusCode).toBe(429)
        expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: null })
      })

      it('a locked closing admin blocks the switch away from that band too', async () => {
        await stubDatabase({ 'band-c': bandC, 'band-b': bandB })
        await activate('band-c', { opening: { profileId: 'p1', pin: '4242' } })
        await wrong(5)

        const response = await activate('band-b', {
          opening: { profileId: 'q1', pin: '4444' },
          closing: { profileId: 'p1', pin: '4242' },
        })

        expect(response.statusCode).toBe(429)
        expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-c' })
      })
    })

    describe('switching the hardware to another band (#1116)', () => {
      const switchProofs = { opening: { profileId: 'q1', pin: '4444' }, closing: { profileId: 'p1', pin: '4242' } }
      const bandBWithPin = { ...bandB, pins: { q1: '4444' } }
      const activeId = async () => ((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json() as { activeWorkspaceId: string | null }).activeWorkspaceId

      it('a Headless Host refuses the app unless its owner allowed it, with a hint, and stays on its band', async () => {
        await stubDatabase({ 'band-a': bandA, 'band-b': bandBWithPin })
        await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })
        writeFileSync(join(stateDir, 'hardware-switch.json'), JSON.stringify({ bandsMayTake: false }))

        const response = await activate('band-b', switchProofs)

        expect(response.statusCode).toBe(403)
        expect(response.json()).toMatchObject({ messageCode: 'hardware.takeoverOff' })
        expect(await activeId()).toBe('band-a')
      })

      it('the first band of a host that serves none needs no permission', async () => {
        await stubDatabase({ 'band-a': bandA })
        writeFileSync(join(stateDir, 'hardware-switch.json'), JSON.stringify({ bandsMayTake: false }))

        expect((await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })).statusCode).toBe(200)
      })

      it('never switches while a gig is running, even with the permission and both proofs - and does again once it stopped', async () => {
        await stubDatabase({ 'band-a': bandA, 'band-b': bandBWithPin })
        await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })
        const bandADb = (await dbHost.databases.open('stageboard-band-a'))!
        const gig = await bandADb.put({ _id: 'show-state', playbackStatus: 'playing' } as { _id: string })

        const refused = await activate('band-b', switchProofs)
        expect(refused.statusCode).toBe(409)
        expect(refused.json()).toMatchObject({ messageCode: 'hardware.gigRunning' })
        expect(await activeId()).toBe('band-a')

        await bandADb.put({ _id: 'show-state', _rev: gig.rev, playbackStatus: 'stopped' } as { _id: string })
        expect((await activate('band-b', switchProofs)).statusCode).toBe(200)
        expect(await activeId()).toBe('band-b')
      })
    })

    describe('GET /host/active-workspace/admins', () => {
      it('is 404 when nothing is active', async () => {
        const response = await app.inject({ method: 'GET', url: '/host/active-workspace/admins' })
        expect(response.statusCode).toBe(404)
      })

      it('lists only the admins (id + name) of the band the server is serving, with no code', async () => {
        await stubDatabase({ 'band-a': bandA, 'band-b': bandB })
        await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })

        const response = await app.inject({ method: 'GET', url: '/host/active-workspace/admins' })

        expect(response.statusCode).toBe(200)
        expect(response.json()).toEqual({ workspaceId: 'band-a', admins: [{ profileId: 'p1', name: 'Name p1' }] })
      })

      it('follows the switch - after switching, it lists the new active band\'s admins, never the old one\'s', async () => {
        await stubDatabase({ 'band-a': bandA, 'band-b': bandB })
        await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })
        await activate('band-b', { opening: { profileId: 'q1', pin: '4444' }, closing: { profileId: 'p1', pin: '4242' } })

        const response = await app.inject({ method: 'GET', url: '/host/active-workspace/admins' })

        expect(response.json()).toEqual({ workspaceId: 'band-b', admins: [{ profileId: 'q1', name: 'Name q1' }] })
      })
    })

    it('reports no active workspace before anything is activated', async () => {
      const response = await app.inject({ method: 'GET', url: '/host/active-workspace' })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ activeWorkspaceId: null })
    })

    it('activates on a first activation (nothing to close) with just the opening admin\'s PIN', async () => {
      await stubDatabase({ 'band-a': bandA })

      const response = await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })

      expect(response.statusCode).toBe(200)
      expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-a' })
    })

    it('returns 403 for a wrong opening PIN and activates nothing', async () => {
      await stubDatabase({ 'band-a': bandA })

      const response = await activate('band-a', { opening: { profileId: 'p1', pin: '0000' } })

      expect(response.statusCode).toBe(403)
      expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: null })
    })

    it('returns 403 for an admin of a *different* workspace (opening proof is checked against the target\'s own roster)', async () => {
      await stubDatabase({ 'band-a': bandA, 'band-b': bandB })

      const response = await activate('band-a', { opening: { profileId: 'q1', pin: '4444' } })

      expect(response.statusCode).toBe(403)
    })

    it('returns 400 for a body that fails schema validation', async () => {
      expect((await activate('band-a', {})).statusCode).toBe(400)
      expect((await activate('band-a', { opening: { profileId: 'p1', pin: '12' } })).statusCode).toBe(400)
    })

    describe('switching away from a currently active workspace', () => {
      beforeEach(async () => {
        await stubDatabase({ 'band-a': bandA, 'band-b': bandB })
        await activate('band-a', { opening: { profileId: 'p1', pin: '4242' } })
      })

      it('returns 400 without closing proof, leaving the current band active', async () => {
        const response = await activate('band-b', { opening: { profileId: 'q1', pin: '4444' } })

        expect(response.statusCode).toBe(400)
        expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-a' })
      })

      it('returns 403 when the closing PIN is wrong, leaving the current band active', async () => {
        const response = await activate('band-b', {
          opening: { profileId: 'q1', pin: '4444' },
          closing: { profileId: 'p1', pin: '0000' },
        })

        expect(response.statusCode).toBe(403)
        expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-a' })
      })

      it('switches with both proofs, leaving no trace of the first band\'s plugins in GET /plugins', async () => {
        await registry.register(fakeShowControlPlugin(), testContext())
        expect(await (await app.inject({ method: 'GET', url: '/plugins' })).json()).toHaveLength(1)

        const response = await activate('band-b', {
          opening: { profileId: 'q1', pin: '4444' },
          closing: { profileId: 'p1', pin: '4242' },
        })

        expect(response.statusCode).toBe(200)
        expect((await app.inject({ method: 'GET', url: '/plugins' })).json()).toEqual([])
        expect((await app.inject({ method: 'GET', url: '/host/active-workspace' })).json()).toEqual({ activeWorkspaceId: 'band-b' })
      })
    })
  })

  describe('POST /host/admin/run - the break-glass commands from a shell on the host', () => {
    const run = (command: string, args: string[], options: { password?: string; remoteAddress?: string } = {}) =>
      app.inject({
        method: 'POST',
        url: '/host/admin/run',
        payload: { command, args },
        headers: { authorization: `Basic ${Buffer.from(`admin:${options.password ?? 'admin'}`).toString('base64')}` },
        ...(options.remoteAddress ? { remoteAddress: options.remoteAddress } : {}),
      })

    it('only from the host machine itself, and only with the host admin login', async () => {
      expect((await run('band:delete', [], { remoteAddress: '192.168.178.50' })).statusCode).toBe(403)
      expect((await run('band:delete', [], { password: 'wrong' })).statusCode).toBe(401)
    })

    it('runs the command in the host and answers with what it printed and its exit code', async () => {
      await seed('band-a', [{ _id: 'workspace:access', code: '1', name: 'Band A' }])
      const listing = await run('band:delete', [])
      expect(listing.statusCode).toBe(200)
      expect(listing.json()).toMatchObject({ exitCode: 0, output: expect.arrayContaining(['  band-a  Band A']) })
      expect((await run('band:delete', ['band-a', '--confirm', 'Band B'])).json()).toMatchObject({ exitCode: 1 })
      expect(await dbHost.databases.list()).toEqual(['stageboard-band-a'])
      expect((await run('format-disk', [])).json()).toMatchObject({ exitCode: 2 })
    })
  })

  describe('DELETE /workspaces/:workspaceId', () => {
    it('deletes the workspace - its database, and with it every login and PIN - when the caller verifies as an admin', async () => {
      const stateDir = mkdtempSync(join(tmpdir(), 'delete-band-'))
      vi.stubEnv('STAGEBOARD_STATE_DIR', stateDir)
      try {
        await seed('band-a', [adminAccount()])
        const response = await app.inject({ method: 'DELETE', url: '/workspaces/band-a', payload: { adminUsername: 'stageboard-band-a-p1', adminPassword: 'correct-pw' } })
        expect(response.statusCode).toBe(204)
        expect(await dbHost.databases.list()).toEqual([])
        expect(readdirSync(join(stateDir, 'deleted-bands'))).toHaveLength(1) // the band stays recoverable (#362)
      } finally {
        vi.unstubAllEnvs()
        rmSync(stateDir, { recursive: true, force: true })
      }
    })

    it('returns 403 when the caller does not verify as an admin', async () => {
      await seed('band-a', [adminAccount()])
      const response = await app.inject({ method: 'DELETE', url: '/workspaces/band-a', payload: { adminUsername: 'stageboard-band-a-p1', adminPassword: 'wrong-pw' } })
      expect(response.statusCode).toBe(403)
      expect(await dbHost.databases.list()).toEqual(['stageboard-band-a'])
    })

    it('returns 400 for a body that fails schema validation', async () => {
      const response = await app.inject({ method: 'DELETE', url: '/workspaces/band-a', payload: {} })
      expect(response.statusCode).toBe(400)
    })
  })

  describe('CORS', () => {
    it('reflects an allowed origin (default FRONTEND_ORIGIN)', async () => {
      // The default's scheme tracks whether this server itself ended up HTTPS (dev certs
      // present locally, absent in CI, same as the plugin-health/stream test below) - a
      // hardcoded 'http://' here would fail locally the moment certs exist on disk. With certs,
      // it's an Http2SecureServer (#129), not a plain HttpsServer - same constructor-name check.
      const scheme = app.server instanceof HttpsServer || app.server.constructor.name === 'Http2SecureServer' ? 'https' : 'http'
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: `${scheme}://localhost:5173` },
      })
      expect(response.headers['access-control-allow-origin']).toBe(`${scheme}://localhost:5173`)
    })

    it('does not reflect a disallowed origin', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: { origin: 'http://evil.example.com' },
      })
      expect(response.headers['access-control-allow-origin']).toBeUndefined()
    })
  })
})
