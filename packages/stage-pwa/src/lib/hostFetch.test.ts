import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RESTART_RETRIES, RESTART_WAIT_MS, hostFetch } from './hostFetch'

const restarting = () => new Response(JSON.stringify({ error: 'host_restarting' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Runs `hostFetch` while letting the waits between attempts pass. */
async function run(url: string, init?: RequestInit): Promise<Response> {
  const pending = hostFetch(url, init)
  await vi.advanceTimersByTimeAsync(RESTART_WAIT_MS * (RESTART_RETRIES + 1))
  return pending
}

describe('hostFetch - a host restarting for a new band (#1062)', () => {
  it('asks again while the host says it is restarting, and returns the real answer', async () => {
    fetchMock.mockResolvedValueOnce(restarting()).mockResolvedValueOnce(restarting()).mockResolvedValueOnce(ok([{ workspaceId: 'b1' }]))
    const response = await run('https://127.0.0.1:8443/workspaces')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([{ workspaceId: 'b1' }])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sends the same request again, body included', async () => {
    fetchMock.mockResolvedValueOnce(restarting()).mockResolvedValueOnce(ok({ status: 'ok' }))
    await run('https://127.0.0.1:8443/workspaces/b1/members/p1/set-pin', { method: 'POST', body: '{"newPin":"1234"}' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST', body: '{"newPin":"1234"}' })
  })

  it('gives up after a few tries and hands back the 503', async () => {
    fetchMock.mockImplementation(async () => restarting())
    const response = await run('https://127.0.0.1:8443/workspaces')
    expect(response.status).toBe(503)
    expect(fetchMock).toHaveBeenCalledTimes(RESTART_RETRIES + 1)
  })

  it('does not ask again for any other 503 (a passive host)', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'passive' }), { status: 503 }))
    const response = await run('https://127.0.0.1:8443/workspaces')
    expect(response.status).toBe(503)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the time limit on every attempt', async () => {
    fetchMock.mockResolvedValueOnce(ok([]))
    await run('https://127.0.0.1:8443/workspaces')
    expect(fetchMock.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal)
  })
})
