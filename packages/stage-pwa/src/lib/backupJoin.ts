import { useEffect, useState } from 'react'
import { getHostUrl } from './hostUrl'

const POLL_MS = 5_000
const TIMEOUT_MS = 4_000

export type BackupJoin = 'code-needed' | 'code-wrong' | null

/**
 * Whether the band's backup is a Headless Host that serves another band and needs its host code, or got a wrong one (#1082,
 * docs/25 §6e): the primary invites it every few seconds and reports the answer in its `/host/lease-status`. Null when there
 * is nothing missing, or the host cannot be asked.
 */
export async function fetchBackupJoin(): Promise<BackupJoin> {
  const base = getHostUrl()
  if (!base) return null
  try {
    const response = await fetch(`${base}/host/lease-status`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) return null
    const answer = ((await response.json()) as { backupJoin?: unknown }).backupJoin
    return answer === 'code-needed' || answer === 'code-wrong' ? answer : null
  } catch {
    return null
  }
}

/** `fetchBackupJoin`, asked again every few seconds while `watch` is on. */
export function useBackupJoin(watch: boolean): BackupJoin {
  const [state, setState] = useState<BackupJoin>(null)
  useEffect(() => {
    if (!watch) {
      setState(null)
      return
    }
    let stopped = false
    const ask = async () => {
      const answer = await fetchBackupJoin()
      if (!stopped) setState(answer)
    }
    void ask()
    const timer = setInterval(() => void ask(), POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [watch])
  return state
}
