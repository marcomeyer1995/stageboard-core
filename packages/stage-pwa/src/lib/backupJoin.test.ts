import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./hostUrl', () => ({ getHostUrl: () => 'https://host.local' }))
const { fetchBackupJoin } = await import('./backupJoin')

afterEach(() => vi.unstubAllGlobals())

function answer(body: unknown, ok = true) {
  const fetchMock = vi.fn(async () => ({ ok, json: async () => body }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('fetchBackupJoin (#1082)', () => {
  it("reads the answer from the own host's lease status", async () => {
    const fetchMock = answer({ backupJoin: 'code-needed' })
    expect(await fetchBackupJoin()).toBe('code-needed')
    expect(fetchMock).toHaveBeenCalledWith('https://host.local/host/lease-status', expect.anything())
    answer({ backupJoin: 'code-wrong' })
    expect(await fetchBackupJoin()).toBe('code-wrong')
  })

  it('is null for nothing to wait for, an unknown value, an error answer, or no answer', async () => {
    answer({ backupJoin: null })
    expect(await fetchBackupJoin()).toBeNull()
    answer({ backupJoin: 'waiting' })
    expect(await fetchBackupJoin()).toBeNull()
    answer({}, false)
    expect(await fetchBackupJoin()).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await fetchBackupJoin()).toBeNull()
  })
})
