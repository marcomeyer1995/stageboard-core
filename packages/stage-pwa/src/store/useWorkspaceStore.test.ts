import { getDeviceId } from '../lib/deviceId'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// This store now imports workspaceDb.ts (removeWorkspaceLocally's destroyLocalWorkspaceDb),
// which constructs a real PouchDB at module load time - unavailable under happy-dom (see
// workspaceDb.test.ts's identical mock, and useProfilesStore.test.ts's for the same reason).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
    destroy() {
      return Promise.resolve()
    }
  },
}))

const getWorkspaceAccessDoc = vi.fn()
const watchWorkspaceAccessDoc = vi.fn()
vi.mock('../lib/workspaceAccessDoc', () => ({
  getWorkspaceAccessDoc: (...args: unknown[]) => getWorkspaceAccessDoc(...args),
  watchWorkspaceAccessDoc: (...args: unknown[]) => watchWorkspaceAccessDoc(...args),
}))

const { useDialogStore } = await import('./useDialogStore')
const { useWorkspaceStore, deriveOwnProfileId } = await import('./useWorkspaceStore')

function stubFetch(response: Partial<Response> | null) {
  const fetchMock = response ? vi.fn().mockResolvedValue(response as Response) : vi.fn().mockRejectedValue(new Error('network down'))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  useWorkspaceStore.setState({
    workspaces: [
      { id: 'band-a', name: 'Band A' },
      { id: 'band-b', name: 'Band B' },
    ],
    activeWorkspaceId: 'band-a',
  })
  useDialogStore.setState({ alert: vi.fn().mockResolvedValue(undefined) })
  getWorkspaceAccessDoc.mockReset().mockResolvedValue(null)
  watchWorkspaceAccessDoc.mockReset().mockReturnValue({ on: () => {}, cancel: () => {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('addWorkspace', () => {
  it('provisions via the Host, stores the founder\'s own credential, and marks the device admin', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    const fetchMock = stubFetch({
      ok: true,
      status: 201,
      json: async () => ({ username: 'stageboard-new-id-p1', password: 'founder-pw' }),
    })

    const workspace = await useWorkspaceStore.getState().addWorkspace('Band C')

    expect(workspace).not.toBeNull()
    expect(workspace?.name).toBe('Band C')
    expect(workspace?.password).toBe('founder-pw')
    expect(workspace?.username).toBe('stageboard-new-id-p1')
    expect(workspace?.isAdmin).toBe(true)
    expect(typeof workspace?.ownProfileId).toBe('string')

    const state = useWorkspaceStore.getState()
    expect(state.activeWorkspaceId).toBe(workspace?.id)
    expect(state.workspaces).toContainEqual(workspace)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces')
    const body = JSON.parse(init.body)
    expect(body.workspaceId).toBe(workspace?.id)
    expect(body.founderId).toBe(workspace?.ownProfileId)
    expect(body.workspaceName).toBe('Band C')

    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('alerts and does not add the workspace when the Host is unreachable', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const before = useWorkspaceStore.getState().workspaces.length
    const workspace = await useWorkspaceStore.getState().addWorkspace('Band C')

    expect(workspace).toBeNull()
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(before)
    expect(alertMock).toHaveBeenCalled()

    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('founds the band entirely locally, with no network call, when no Host is configured (Tier-A local-only founding)', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const workspace = await useWorkspaceStore.getState().addWorkspace('Band C')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(workspace).not.toBeNull()
    expect(workspace?.name).toBe('Band C')
    expect(workspace?.isAdmin).toBe(true)
    expect(workspace?.username).toBeUndefined()
    expect(workspace?.password).toBeUndefined()
    expect(typeof workspace?.ownProfileId).toBe('string')
    expect(useWorkspaceStore.getState().workspaces).toContainEqual(workspace)
    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe(workspace?.id)
  })
})

describe('connectWorkspace', () => {
  it('provisions the already-locally-founded workspace\'s founder account and stores the returned credentials', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', ownProfileId: 'founder-id', isAdmin: true }],
      activeWorkspaceId: 'band-a',
    })
    const fetchMock = stubFetch({
      ok: true,
      status: 201,
      json: async () => ({ username: 'stageboard-band-a-founder-id', password: 'founder-pw' }),
    })

    const ok = await useWorkspaceStore.getState().connectWorkspace('band-a', 'https://host-computer:3001')

    expect(ok).toBe(true)
    const workspace = useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')
    expect(workspace?.username).toBe('stageboard-band-a-founder-id')
    expect(workspace?.password).toBe('founder-pw')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces')
    // The founding device gets its own login, like every device (#960).
    expect(JSON.parse(init.body)).toEqual({ workspaceId: 'band-a', founderId: 'founder-id', workspaceName: 'Band A', deviceId: getDeviceId() })
  })

  it('alerts and returns false, leaving the workspace local-only, when the server call fails', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', ownProfileId: 'founder-id', isAdmin: true }],
      activeWorkspaceId: 'band-a',
    })
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const ok = await useWorkspaceStore.getState().connectWorkspace('band-a', 'https://host-computer:3001')

    expect(ok).toBe(false)
    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')?.username).toBeUndefined()
    expect(alertMock).toHaveBeenCalled()
  })
})

describe('joinWithPassword', () => {
  it('records the username/password/isAdmin on an already-known workspace and activates it, without touching others', () => {
    useWorkspaceStore.getState().joinWithPassword('band-b', 'stageboard-band-b-p1', 'joined-pw', true)

    const state = useWorkspaceStore.getState()
    const joined = state.workspaces.find((w) => w.id === 'band-b')
    expect(joined?.password).toBe('joined-pw')
    expect(joined?.username).toBe('stageboard-band-b-p1')
    expect(joined?.isAdmin).toBe(true)
    expect(state.workspaces.find((w) => w.id === 'band-a')?.password).toBeUndefined()
    expect(state.activeWorkspaceId).toBe('band-b')
  })

  it('adds a brand-new entry (name falls back to the id) for a workspace not known locally yet', () => {
    useWorkspaceStore.getState().joinWithPassword('band-c', 'stageboard-band-c-p1', 'raw-pw', false)

    const state = useWorkspaceStore.getState()
    const added = state.workspaces.find((w) => w.id === 'band-c')
    expect(added).toEqual({
      id: 'band-c',
      name: 'band-c',
      password: 'raw-pw',
      username: 'stageboard-band-c-p1',
      isAdmin: false,
    })
    expect(state.activeWorkspaceId).toBe('band-c')
  })
})

describe('deleteWorkspace', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('deletes the workspace via the Host, removes it locally, and picks a new active workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true },
        { id: 'band-b', name: 'Band B' },
      ],
      activeWorkspaceId: 'band-a',
    })
    const fetchMock = stubFetch({ ok: true, status: 204 })

    const result = await useWorkspaceStore.getState().deleteWorkspace('band-a')

    expect(result).toBe(true)
    const state = useWorkspaceStore.getState()
    expect(state.workspaces.find((w) => w.id === 'band-a')).toBeUndefined()
    expect(state.activeWorkspaceId).toBe('band-b')

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a')
    expect(init.method).toBe('DELETE')
    expect(JSON.parse(init.body)).toEqual({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'admin-pw' })
  })

  it('returns false without calling the Host for a non-admin workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false }],
      activeWorkspaceId: 'band-a',
    })
    const fetchMock = stubFetch({ ok: true, status: 204 })

    expect(await useWorkspaceStore.getState().deleteWorkspace('band-a')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('drops a local-only workspace (no server yet) with no network call - RosterSetupView.tsx\'s "Neu anfangen" relies on this', async () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', ownProfileId: 'founder-id', isAdmin: true },
        { id: 'band-b', name: 'Band B' },
      ],
      activeWorkspaceId: 'band-a',
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await useWorkspaceStore.getState().deleteWorkspace('band-a')

    expect(result).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')).toBeUndefined()
  })

  it('alerts and returns false, keeping the workspace, when the Host call fails', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
      activeWorkspaceId: 'band-a',
    })
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().deleteWorkspace('band-a')

    expect(result).toBe(false)
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(1)
    expect(alertMock).toHaveBeenCalled()
  })
})

describe('removeWorkspaceLocally (2026-09-02 thirteenth follow-up: the non-destructive, non-admin-gated counterpart to deleteWorkspace)', () => {
  it('drops the workspace locally and picks a new active workspace, with no network call at all', async () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false },
        { id: 'band-b', name: 'Band B' },
      ],
      activeWorkspaceId: 'band-a',
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await useWorkspaceStore.getState().removeWorkspaceLocally('band-a')

    const state = useWorkspaceStore.getState()
    expect(state.workspaces.find((w) => w.id === 'band-a')).toBeUndefined()
    expect(state.activeWorkspaceId).toBe('band-b')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leaves the active workspace alone when removing a different one', async () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A' },
        { id: 'band-b', name: 'Band B' },
      ],
      activeWorkspaceId: 'band-a',
    })

    await useWorkspaceStore.getState().removeWorkspaceLocally('band-b')

    expect(useWorkspaceStore.getState().activeWorkspaceId).toBe('band-a')
  })

  it('works regardless of isAdmin - unlike deleteWorkspace, this is not an admin-only action', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false }],
      activeWorkspaceId: 'band-a',
    })

    await useWorkspaceStore.getState().removeWorkspaceLocally('band-a')

    expect(useWorkspaceStore.getState().workspaces).toHaveLength(0)
  })
})

describe('createMember', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('posts this workspace\'s own credential plus the new member\'s chosen options, and returns the provisioned credential', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
    const fetchMock = stubFetch({
      ok: true,
      status: 201,
      json: async () => ({ username: 'stageboard-band-a-p2', password: 'generated-pw' }),
    })

    const result = await useWorkspaceStore.getState().createMember('band-a', { profileId: 'p2', isAdmin: true })

    expect(result).toEqual({ username: 'stageboard-band-a-p2', password: 'generated-pw' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/members')
    expect(JSON.parse(init.body)).toEqual({
      adminUsername: 'stageboard-band-a-p1',
      adminPassword: 'admin-pw',
      profileId: 'p2',
      password: undefined,
      isAdmin: true,
    })
  })

  it('returns null without calling the Host for a non-admin workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false }],
    })
    const fetchMock = stubFetch({ ok: true, status: 201, json: async () => ({}) })

    expect(await useWorkspaceStore.getState().createMember('band-a', { profileId: 'p3' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('alerts with a distinct "no longer admin" message on a 403 (not the generic unreachable one), and returns null', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().createMember('band-a', { profileId: 'p2' })).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('kein Admin mehr'))
  })
})

describe('setMemberAdmin', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('returns true on success', async () => {
    stubFetch({ ok: true, status: 204 })
    expect(await useWorkspaceStore.getState().setMemberAdmin('band-a', 'p2', true)).toBe(true)
  })

  it('alerts with the specific last-admin message on a 400, and returns false', async () => {
    stubFetch({ ok: false, status: 400 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().setMemberAdmin('band-a', 'p1', false)).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Mindestens ein Admin'))
  })

  it('alerts with a distinct "no longer admin" message on a 403 (not the generic unreachable one), and returns false', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().setMemberAdmin('band-a', 'p2', true)).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('kein Admin mehr'))
  })
})

describe('renameWorkspace (#58)', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('renames a local-only workspace (no username) purely locally, with no network call', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Band A' }] })
    const fetchMock = stubFetch({ ok: true, status: 200 })

    expect(await useWorkspaceStore.getState().renameWorkspace('band-a', 'New Name')).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')?.name).toBe('New Name')
  })

  it('posts to the Host for a server-connected admin workspace, then updates the name locally', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
    const fetchMock = stubFetch({ ok: true, status: 200 })

    expect(await useWorkspaceStore.getState().renameWorkspace('band-a', 'New Name')).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://host-computer:3001/workspaces/band-a/name',
      expect.objectContaining({
        body: JSON.stringify({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'admin-pw', name: 'New Name' }),
      }),
    )
    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')?.name).toBe('New Name')
  })

  it('returns false without calling the Host for a non-admin workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'pw', username: 'stageboard-band-a-p2', isAdmin: false }],
    })
    const fetchMock = stubFetch({ ok: true, status: 200 })

    expect(await useWorkspaceStore.getState().renameWorkspace('band-a', 'New Name')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('alerts with a distinct "no longer admin" message on a 403, and returns false', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().renameWorkspace('band-a', 'New Name')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('kein Admin mehr'))
  })
})

describe('initNameSync (#58)', () => {
  it('seeds the workspace name from the local workspace:access doc if it differs, and starts watching for future changes', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Stale Name' }] })
    getWorkspaceAccessDoc.mockResolvedValue({ code: '12345678', name: 'Fresh Name' })

    await useWorkspaceStore.getState().initNameSync('band-a')

    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')?.name).toBe('Fresh Name')
    expect(watchWorkspaceAccessDoc).toHaveBeenCalledWith('band-a', expect.any(Function))
  })

  it('applies a later remote rename picked up by the live watcher', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Band A' }] })
    getWorkspaceAccessDoc.mockResolvedValue(null)
    let onChange: ((doc: { code: string; name: string }) => void) | undefined
    watchWorkspaceAccessDoc.mockImplementation((_workspaceId: string, cb: (doc: { code: string; name: string }) => void) => {
      onChange = cb
      return { on: () => {}, cancel: () => {} }
    })

    await useWorkspaceStore.getState().initNameSync('band-a')
    onChange?.({ code: '12345678', name: 'Renamed By Another Device' })

    expect(useWorkspaceStore.getState().workspaces.find((w) => w.id === 'band-a')?.name).toBe('Renamed By Another Device')
  })

  it('cancels the previous watcher when called again for a new workspace', async () => {
    const cancel = vi.fn()
    watchWorkspaceAccessDoc.mockReturnValueOnce({ on: () => {}, cancel })

    await useWorkspaceStore.getState().initNameSync('band-a')
    await useWorkspaceStore.getState().initNameSync('band-b')

    expect(cancel).toHaveBeenCalled()
  })
})

describe('setLocalAdminFlag', () => {
  it('flips isAdmin on the named workspace, locally, without any network call', () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', isAdmin: true },
        { id: 'band-b', name: 'Band B', isAdmin: true },
      ],
    })

    useWorkspaceStore.getState().setLocalAdminFlag('band-a', false)

    const workspaces = useWorkspaceStore.getState().workspaces
    expect(workspaces.find((w) => w.id === 'band-a')?.isAdmin).toBe(false)
    expect(workspaces.find((w) => w.id === 'band-b')?.isAdmin).toBe(true)
  })
})

describe('removeMember', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('returns true on success', async () => {
    stubFetch({ ok: true, status: 204 })
    expect(await useWorkspaceStore.getState().removeMember('band-a', 'p2')).toBe(true)
  })

  it('alerts with the specific last-admin message on a 400, and returns false', async () => {
    stubFetch({ ok: false, status: 400 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().removeMember('band-a', 'p1')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Mindestens ein Admin'))
  })

  it('alerts with a distinct "no longer admin" message on a 403 (not the generic unreachable one), and returns false', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().removeMember('band-a', 'p2')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('kein Admin mehr'))
  })
})

describe('resetMemberPassword', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('posts this workspace\'s own admin credential and returns the freshly reset credentials', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-a-p2', password: 'new-random-pw' }),
    })

    const credentials = await useWorkspaceStore.getState().resetMemberPassword('band-a', 'p2')

    expect(credentials).toEqual({ username: 'stageboard-band-a-p2', password: 'new-random-pw' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/members/p2/reset-password')
    expect(JSON.parse(init.body)).toEqual({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'admin-pw' })
  })

  it('alerts with a distinct "no longer admin" message on a 403, and returns null', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().resetMemberPassword('band-a', 'p2')).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('kein Admin mehr'))
  })

  it('returns null without calling the Host for a non-admin workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false }],
    })
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({}) })

    expect(await useWorkspaceStore.getState().resetMemberPassword('band-a', 'p2')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('2026-09-02 second follow-up: alerts with a distinct "only admin accounts" message on a 400 (non-admin target)', async () => {
    stubFetch({ ok: false, status: 400 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().resetMemberPassword('band-a', 'p2')).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Nur Admin-Konten'))
  })
})

describe('setOwnPin (2026-09-02 second follow-up: admin self-service PIN assignment)', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'old-pin', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('posts this device\'s own current credentials plus its deviceId, and updates the stored credentials on success', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-a-p1~device-1', password: 'fresh-device-pw', isAdmin: true }),
    })

    const result = await useWorkspaceStore.getState().setOwnPin('band-a', 'p1', '9876')

    expect(result).toEqual({ username: 'stageboard-band-a-p1~device-1', password: 'fresh-device-pw' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/members/p1/set-pin')
    expect(JSON.parse(init.body)).toEqual({
      callerUsername: 'stageboard-band-a-p1',
      callerPassword: 'old-pin',
      newPin: '9876',
      deviceId: expect.any(String),
    })
    expect(useWorkspaceStore.getState().workspaces).toContainEqual(
      expect.objectContaining({ id: 'band-a', password: 'fresh-device-pw', username: 'stageboard-band-a-p1~device-1' }),
    )
  })

  it('alerts with a distinct message on a 403 (wrong current PIN, or not this profile anymore)', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().setOwnPin('band-a', 'p1', '9876')).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Aktuelles Passwort falsch'))
  })

  it('alerts with a distinct message on a 400 (invalid PIN format)', async () => {
    stubFetch({ ok: false, status: 400 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().setOwnPin('band-a', 'p1', '12345')).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('4 Ziffern'))
  })

  it('returns null without calling the Host when this workspace has no stored credentials at all', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Band A' }] })
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({}) })

    expect(await useWorkspaceStore.getState().setOwnPin('band-a', 'p1', '9876')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('alerts with a distinct network-failure message when fetch itself throws', async () => {
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().setOwnPin('band-a', 'p1', '9876')).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Kein Host erreichbar'))
  })
})

describe('getAccessCode / rotateAccessCode (2026-09-01 WiFi-style redesign)', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'admin-pw', username: 'stageboard-band-a-p1', isAdmin: true }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('getAccessCode posts this workspace\'s own admin credential and returns the current standing code', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ code: '12345678' }) })

    const result = await useWorkspaceStore.getState().getAccessCode('band-a')

    expect(result).toEqual({ code: '12345678' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/access-code')
    expect(JSON.parse(init.body)).toEqual({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'admin-pw' })
  })

  it('getAccessCode returns null without calling the Host for a non-admin workspace', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', password: 'member-pw', username: 'stageboard-band-a-p2', isAdmin: false }],
    })
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({}) })

    expect(await useWorkspaceStore.getState().getAccessCode('band-a')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('getAccessCode returns null when the Host is unreachable', async () => {
    stubFetch(null)

    expect(await useWorkspaceStore.getState().getAccessCode('band-a')).toBeNull()
  })

  it('rotateAccessCode posts to the rotate route and returns the fresh code', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ code: '87654321' }) })

    const result = await useWorkspaceStore.getState().rotateAccessCode('band-a')

    expect(result).toEqual({ code: '87654321' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/access-code/rotate')
    expect(JSON.parse(init.body)).toEqual({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'admin-pw' })
  })

  it('rotateAccessCode alerts and returns null when the Host is unreachable', async () => {
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().rotateAccessCode('band-a')

    expect(result).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('nicht erreichbar'))
  })
})

describe('fetchActiveWorkspaceHardware / activateWorkspaceHardware', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('fetchActiveWorkspaceHardware returns the active workspace id', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ activeWorkspaceId: 'band-a' }) })

    const result = await useWorkspaceStore.getState().fetchActiveWorkspaceHardware()

    expect(result).toEqual({ activeWorkspaceId: 'band-a' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://host-computer:3001/host/active-workspace')
  })

  it('fetchActiveWorkspaceHardware returns null when the Host is unreachable', async () => {
    stubFetch(null)
    expect(await useWorkspaceStore.getState().fetchActiveWorkspaceHardware()).toBeNull()
  })

  it('activateWorkspaceHardware posts the opening admin proof', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ status: 'ok' }) })

    const result = await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' })

    expect(result).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-b/activate-hardware')
    expect(JSON.parse(init.body)).toEqual({ opening: { profileId: 'q1', pin: '4444' } })
  })

  it('activateWorkspaceHardware tells what the host lacks when it is a device that cannot switch hardware (#962)', async () => {
    const body = { error: 'capability_missing', capability: 'hardware', needs: 'a desktop machine' }
    stubFetch({ ok: false, status: 501, json: async () => body, clone: () => ({ json: async () => body }) as unknown as Response })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' })).toBe(false)

    expect(alertMock).toHaveBeenCalledTimes(1)
    expect(alertMock.mock.calls[0][0]).toContain('a desktop machine')
  })

  it('activateWorkspaceHardware also posts the closing admin proof when given', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ status: 'ok' }) })

    await useWorkspaceStore
      .getState()
      .activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' }, { profileId: 'p1', pin: '4242' })

    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({
      opening: { profileId: 'q1', pin: '4444' },
      closing: { profileId: 'p1', pin: '4242' },
    })
  })

  it('activateWorkspaceHardware alerts and returns false on a 403 (proof rejected)', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '0000' })

    expect(result).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Admin-Nachweis'))
  })

  it('activateWorkspaceHardware shows the host\'s own reason: a gig is running, or bands may not take the hardware (#1116)', async () => {
    for (const [status, messageCode, text] of [[409, 'hardware.gigRunning', 'Auftritt'], [403, 'hardware.takeoverOff', 'nicht erlaubt']] as const) {
      const body = { status: 'error', messageCode, message: 'x' }
      stubFetch({ ok: false, status, json: async () => body, clone: () => ({ json: async () => body }) as unknown as Response })
      const alertMock = vi.fn().mockResolvedValue(undefined)
      useDialogStore.setState({ alert: alertMock })

      expect(await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' })).toBe(false)

      expect(alertMock.mock.calls[0][0]).toContain(text)
    }
  })

  it('activateWorkspaceHardware alerts and returns false when the Host is unreachable', async () => {
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' })

    expect(result).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('nicht erreichbar'))
  })

  it('verifyAdminPin posts the profile and PIN and returns true when the server accepts', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ status: 'ok' }) })

    expect(await useWorkspaceStore.getState().verifyAdminPin('band-b', 'q1', '4444')).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-b/verify-admin-pin')
    expect(JSON.parse(init.body)).toEqual({ profileId: 'q1', pin: '4444' })
  })

  it('verifyAdminPin alerts "Falscher PIN" and returns false on a 403', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().verifyAdminPin('band-b', 'q1', '0000')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith('Falscher PIN.')
  })

  it('verifyAdminPin tells a locked-out admin how many minutes to wait (429 + Retry-After), rounding up', async () => {
    stubFetch({ ok: false, status: 429, headers: new Headers({ 'retry-after': '241' }) })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().verifyAdminPin('band-b', 'q1', '4444')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('gesperrt'))
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('5 Min.'))
  })

  it('activateWorkspaceHardware tells a locked-out admin to wait, instead of calling the proof rejected', async () => {
    stubFetch({ ok: false, status: 429, headers: new Headers({ 'retry-after': '60' }) })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().activateWorkspaceHardware('band-b', { profileId: 'q1', pin: '4444' })).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('1 Min.'))
    expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining('Admin-Nachweis'))
  })

  it('verifyAdminPin alerts and returns false when the Host is unreachable', async () => {
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().verifyAdminPin('band-b', 'q1', '4444')).toBe(false)
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('nicht erreichbar'))
  })
})

describe('listWorkspaces', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('fetches every workspace the Host hosts, with no code and no auth', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => [
        { workspaceId: 'band-a', workspaceName: 'Band A' },
        { workspaceId: 'ggh', workspaceName: 'ggh' },
      ],
    })

    const result = await useWorkspaceStore.getState().listWorkspaces()

    expect(result).toEqual([
      { workspaceId: 'band-a', workspaceName: 'Band A' },
      { workspaceId: 'ggh', workspaceName: 'ggh' },
    ])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces')
    // No auth, no code - only a time limit, so a host that is gone counts as unreachable (#782).
    expect(init?.headers).toBeUndefined()
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns null quietly when no Host is configured - a background load, no pop-up', async () => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().listWorkspaces()

    expect(result).toBeNull()
    expect(alertMock).not.toHaveBeenCalled()
  })

  it('alerts with a distinct network-failure message when fetch itself throws', async () => {
    stubFetch(null)
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().listWorkspaces()

    expect(result).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Kein Host erreichbar'))
  })

  it('alerts with a distinct server-error message for a non-ok response', async () => {
    stubFetch({ ok: false, status: 500 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const result = await useWorkspaceStore.getState().listWorkspaces()

    expect(result).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Fehler beim Host'))
  })
})

describe('fetchRoster', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('resolves the workspace + code to its roster, without touching local state', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({
        workspaceId: 'band-c',
        workspaceName: 'Band C',
        members: [{ profileId: 'p1', name: 'Marco', isAdmin: false }],
      }),
    })

    const roster = await useWorkspaceStore.getState().fetchRoster('band-c', '11112222')

    expect(roster).toEqual({
      workspaceId: 'band-c',
      workspaceName: 'Band C',
      members: [{ profileId: 'p1', name: 'Marco', isAdmin: false }],
    })
    expect(useWorkspaceStore.getState().workspaces).not.toContainEqual(expect.objectContaining({ id: 'band-c' }))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-c/roster')
    expect(JSON.parse(init.body)).toEqual({ code: '11112222' })
  })

  it('alerts with "Falscher Code" and returns null for a wrong code', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const roster = await useWorkspaceStore.getState().fetchRoster('band-c', '00000000')

    expect(roster).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Falscher Code'))
  })

  it('alerts with a distinct network-failure message when fetch itself throws, not "Falscher Code"', async () => {
    stubFetch(null) // simulates fetch() rejecting, e.g. TypeError: Failed to fetch
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const roster = await useWorkspaceStore.getState().fetchRoster('band-c', '11112222')

    expect(roster).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Kein Host erreichbar'))
    expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining('Falscher Code'))
  })

  it('alerts with a distinct server-error message for a non-403 failure response', async () => {
    stubFetch({ ok: false, status: 500 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const roster = await useWorkspaceStore.getState().fetchRoster('band-c', '11112222')

    expect(roster).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Fehler beim Host'))
    expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining('Falscher Code'))
  })
})

describe('joinAsMember', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('posts the code, optional password, and profileId; adds the workspace with the resolved credentials; and activates it', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-c-p2', password: 'member-pw', isAdmin: false }),
    })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p2', 'their-pin')

    expect(workspace).toEqual({
      id: 'band-c',
      name: 'Band C',
      password: 'member-pw',
      username: 'stageboard-band-c-p2',
      isAdmin: false,
    })
    const state = useWorkspaceStore.getState()
    expect(state.workspaces).toContainEqual(workspace)
    expect(state.activeWorkspaceId).toBe('band-c')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-c/join/p2')
    expect(JSON.parse(init.body)).toEqual({ code: '11112222', password: 'their-pin', deviceId: expect.any(String) })
  })

  it('resolves with isAdmin: true when the picked account holds the admin role', async () => {
    stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-c-p1', password: 'admin-pw', isAdmin: true }),
    })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '33334444', 'p1', 'admin-pw')

    expect(workspace?.isAdmin).toBe(true)
  })

  it('leaving the password blank still joins - it is the code-based recovery path, not an error', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-c-p1', password: 'fresh-recovered-pw', isAdmin: true }),
    })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p1')

    expect(workspace?.password).toBe('fresh-recovered-pw')
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(init.body)).toEqual({ code: '11112222', password: undefined, deviceId: expect.any(String) })
  })

  it('alerts with a distinct "wrong code/password" message on a 403, and returns null', async () => {
    stubFetch({ ok: false, status: 403 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p1', 'wrong')

    expect(workspace).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Falscher Code oder falscher PIN'))
  })

  it('alerts with "Unbekanntes Mitglied" and returns null for a 404', async () => {
    stubFetch({ ok: false, status: 404 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'unknown-profile')

    expect(workspace).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Unbekanntes Mitglied'))
  })

  it('alerts with a distinct network-failure message when fetch itself throws', async () => {
    stubFetch(null) // simulates fetch() rejecting, e.g. TypeError: Failed to fetch
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p1')

    expect(workspace).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Kein Host erreichbar'))
    expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining('Falscher Code'))
  })

  it('gives up on a host that never answers after 8 s and says no host is reachable (#782)', async () => {
    // A host that is gone answers nothing: the request only ends when its signal aborts.
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')))
    })))
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const pending = useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p1')
    expect(timeout).toHaveBeenCalledWith(8_000)
    limit.abort()

    expect(await pending).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Kein Host erreichbar'))
    timeout.mockRestore()
  })

  it('alerts with a distinct server-error message for a non-403/404 failure response', async () => {
    stubFetch({ ok: false, status: 500 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p1')

    expect(workspace).toBeNull()
    expect(alertMock).toHaveBeenCalledWith(expect.stringContaining('Fehler beim Host'))
    expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining('Falscher Code'))
  })

  it('found live, 2026-09-10: never sets ownProfileId on success, even though it now knows the profileId - App.tsx\'s foundedHere gate reads that field as "this device founded the workspace", and a joining device setting it landed on the founding wizard for an already-real, already-populated band (destroyed Marco\'s real S.O.A.T. workspace the first time this class of bug was hit)', async () => {
    stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-c-p2', password: 'member-pw', isAdmin: false }),
    })

    const workspace = await useWorkspaceStore.getState().joinAsMember('band-c', 'Band C', '11112222', 'p2')

    expect(workspace?.ownProfileId).toBeUndefined()
  })
})

describe('fetchActiveWorkspaceAdmins', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('returns the active band\'s admins from the server, with no code', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ workspaceId: 'band-a', admins: [{ profileId: 'p1', name: 'Marco' }] }),
    })

    expect(await useWorkspaceStore.getState().fetchActiveWorkspaceAdmins()).toEqual([{ profileId: 'p1', name: 'Marco' }])
    expect(fetchMock.mock.calls[0][0]).toBe('https://host-computer:3001/host/active-workspace/admins')
  })

  it('returns null, without alerting, when nothing is active (404)', async () => {
    stubFetch({ ok: false, status: 404 })
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })

    expect(await useWorkspaceStore.getState().fetchActiveWorkspaceAdmins()).toBeNull()
    expect(alertMock).not.toHaveBeenCalled()
  })

  it('returns null when the Host is unreachable', async () => {
    stubFetch(null)
    expect(await useWorkspaceStore.getState().fetchActiveWorkspaceAdmins()).toBeNull()
  })
})

describe('fetchHostInfo', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('fetches the server\'s own LAN IP and hostname', async () => {
    const fetchMock = stubFetch({ ok: true, status: 200, json: async () => ({ lanIp: '192.168.1.50', hostname: 'stageboard.local' }) })

    const result = await useWorkspaceStore.getState().fetchHostInfo()

    expect(result).toEqual({ lanIp: '192.168.1.50', hostname: 'stageboard.local' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://host-computer:3001/host/info')
  })

  it('returns null when the Host is unreachable', async () => {
    stubFetch(null)
    expect(await useWorkspaceStore.getState().fetchHostInfo()).toBeNull()
  })
})

describe('activateProfile', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', username: 'stageboard-band-a-p1~device-1', password: 'old-pw', isAdmin: false }],
    })
  })

  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
  })

  it('posts the caller\'s own credentials and the target profileId, then updates the workspace with the resolved credentials, without touching ownProfileId', async () => {
    const fetchMock = stubFetch({
      ok: true,
      status: 200,
      json: async () => ({ username: 'stageboard-band-a-p1~device-1', password: 'fresh-pw', isAdmin: false }),
    })

    const workspace = await useWorkspaceStore.getState().activateProfile('band-a', 'p1')

    expect(workspace).toEqual({
      id: 'band-a',
      name: 'Band A',
      username: 'stageboard-band-a-p1~device-1',
      password: 'fresh-pw',
      isAdmin: false,
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://host-computer:3001/workspaces/band-a/members/p1/activate')
    expect(JSON.parse(init.body)).toEqual({
      callerUsername: 'stageboard-band-a-p1~device-1',
      callerPassword: 'old-pw',
      password: undefined,
      deviceId: expect.any(String),
    })
  })

  it('takes the admin rights the host answers - the background check of the own person (#978)', async () => {
    stubFetch({ ok: true, status: 200, json: async () => ({ username: 'stageboard-band-a-p1~device-1', password: 'old-pw', isAdmin: true }) })
    await useWorkspaceStore.getState().activateProfile('band-a', 'p1', undefined, { silent: true })
    expect(useWorkspaceStore.getState().workspaces[0]?.isAdmin).toBe(true)
  })

  it('silent: a refusal or no host shows no dialog and changes nothing; without silent the dialog stays', async () => {
    const alertMock = vi.fn().mockResolvedValue(undefined)
    useDialogStore.setState({ alert: alertMock })
    stubFetch({ ok: false, status: 403, json: async () => ({}) })
    expect(await useWorkspaceStore.getState().activateProfile('band-a', 'p1', undefined, { silent: true })).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    expect(await useWorkspaceStore.getState().activateProfile('band-a', 'p1', undefined, { silent: true })).toBeNull()
    expect(alertMock).not.toHaveBeenCalled()
    expect(useWorkspaceStore.getState().workspaces[0]).toMatchObject({ password: 'old-pw', isAdmin: false })
    stubFetch({ ok: false, status: 403, json: async () => ({}) })
    await useWorkspaceStore.getState().activateProfile('band-a', 'p1', '0000')
    expect(alertMock).toHaveBeenCalledTimes(1)
  })

  it('returns null without calling fetch when this workspace has no cached credentials yet', async () => {
    useWorkspaceStore.setState({ workspaces: [{ id: 'band-a', name: 'Band A' }] })
    const fetchMock = stubFetch(null)

    const workspace = await useWorkspaceStore.getState().activateProfile('band-a', 'p1')

    expect(workspace).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('deriveOwnProfileId', () => {
  it('parses the profileId back out of username, given the known workspaceId and deviceId', () => {
    const workspace = { id: 'band-a', username: 'stageboard-band-a-p1~device-1' }
    expect(deriveOwnProfileId(workspace, 'device-1')).toBe('p1')
  })

  it('is unaffected by hyphens inside the workspaceId or profileId themselves', () => {
    const workspace = { id: '665e69d9-c603-4c44-8f8f-2a034d3656ea', username: 'stageboard-665e69d9-c603-4c44-8f8f-2a034d3656ea-my-profile-id~device-1' }
    expect(deriveOwnProfileId(workspace, 'device-1')).toBe('my-profile-id')
  })

  it('is null when username is missing entirely', () => {
    expect(deriveOwnProfileId({ id: 'band-a', username: undefined }, 'device-1')).toBeNull()
  })

  it('is null when username does not correspond to this exact workspaceId + deviceId', () => {
    expect(deriveOwnProfileId({ id: 'band-a', username: 'stageboard-band-b-p1~device-1' }, 'device-1')).toBeNull()
    expect(deriveOwnProfileId({ id: 'band-a', username: 'stageboard-band-a-p1~device-2' }, 'device-1')).toBeNull()
  })

  it('found live, 2026-09-09, second gap on the same tablet: recovers a bare memberUsername anchor from before the per-device-account migration (no ~deviceId suffix at all)', () => {
    const workspace = { id: 'band-a', username: 'stageboard-band-a-p1' }
    expect(deriveOwnProfileId(workspace, 'device-1')).toBe('p1')
  })

  it('still handles hyphens inside workspaceId/profileId for the legacy no-suffix shape', () => {
    const workspace = { id: '665e69d9-c603-4c44-8f8f-2a034d3656ea', username: 'stageboard-665e69d9-c603-4c44-8f8f-2a034d3656ea-71a98bdc-ddf9-4a68-bb70-0752a1934854' }
    expect(deriveOwnProfileId(workspace, 'device-1')).toBe('71a98bdc-ddf9-4a68-bb70-0752a1934854')
  })

  it('does not misread a normal deviceUsername belonging to a different device as this device\'s own legacy anchor', () => {
    const workspace = { id: 'band-a', username: 'stageboard-band-a-p1~some-other-device' }
    expect(deriveOwnProfileId(workspace, 'device-1')).toBeNull()
  })
})

describe('addWorkspace - proof for the Host (#364)', () => {
  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(import.meta.env as any).VITE_HOST_URL = 'https://host-computer:3001'
  })
  afterEach(() => {
    delete (import.meta.env as unknown as Record<string, unknown>).VITE_HOST_URL
    vi.unstubAllGlobals()
  })

  it('sends an admin login of another band on this device as proof - no question', async () => {
    useWorkspaceStore.setState({
      workspaces: [{ id: 'band-a', name: 'Band A', isAdmin: true, username: 'stageboard-band-a-p1', password: 'pw-a' }],
    })
    const fetchMock = stubFetch({ ok: true, status: 201, json: async () => ({ username: 'u', password: 'p' }) })
    const promptText = vi.fn()
    useDialogStore.setState({ promptText })

    expect(await useWorkspaceStore.getState().addWorkspace('Neue Band')).not.toBeNull()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ adminUsername: 'stageboard-band-a-p1', adminPassword: 'pw-a' })
    expect(promptText).not.toHaveBeenCalled()
  })

  it('never hands this server\'s admin login to another server typed in by hand (#396 review)', async () => {
    useWorkspaceStore.setState({
      workspaces: [
        { id: 'band-a', name: 'Band A', isAdmin: true, username: 'stageboard-band-a-p1', password: 'pw-a' },
        { id: 'solo', name: 'Solo', ownProfileId: 'me', isAdmin: true },
      ],
    })
    const fetchMock = stubFetch({ ok: true, status: 201, json: async () => ({ username: 'u', password: 'p' }) })
    await useWorkspaceStore.getState().connectWorkspace('solo', 'https://other-server')
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.adminUsername).toBeUndefined()
    expect(body.adminPassword).toBeUndefined()
  })

  it('without admin rights here, explains who can found a band - and founds nothing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({ code: 'admin-required' }) }))
    const alert = vi.fn(async () => {})
    useDialogStore.setState({ alert })
    const before = useWorkspaceStore.getState().workspaces.length

    expect(await useWorkspaceStore.getState().addWorkspace('Neue Band')).toBeNull()
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('nur ein Band-Admin'), expect.anything())
    expect(useWorkspaceStore.getState().workspaces).toHaveLength(before)
  })
})
