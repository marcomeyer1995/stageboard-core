/**
 * Every request the band store makes to the host (`useWorkspaceStore`).
 *
 * - **A limit**: a host that is gone (switched off, its Wi-Fi dropped) answers nothing, and a request to it hangs instead of
 *   failing - the join screen and the band settings waited without a word (#782). After `HOST_TIMEOUT_MS` it counts as "no host
 *   reachable". 8 s: longer than any answer of a running host under load (a full sync), shorter than a person waits. A caller's
 *   own signal wins.
 * - **A host that is restarting** answers `503 {"error":"host_restarting"}` at once (the tablet host while it starts again for
 *   another band, or before its app listens - #1062). That is a short moment, not a fault: asked again a few times before it
 *   counts as an answer.
 */

export const HOST_TIMEOUT_MS = 8_000
export const RESTART_RETRIES = 6
export const RESTART_WAIT_MS = 500

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function isRestarting(response: Response): Promise<boolean> {
  if (response.status !== 503) return false
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null
  return body?.error === 'host_restarting'
}

export async function hostFetch(input: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(input, { ...init, signal: init.signal ?? AbortSignal.timeout(HOST_TIMEOUT_MS) })
    if (attempt >= RESTART_RETRIES || !(await isRestarting(response))) return response
    await wait(RESTART_WAIT_MS)
  }
}
