import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { isDesktopApp, pairWithOwnDesktopHost } from '../lib/native'
import { setDesktopHost, useDesktopHostStore } from './desktopHost'
import { startAndroidHost } from './localHost'

/**
 * Starts this device as the band's host and pairs the app with it (Android and desktop app) - for founding a band nobody else
 * hosts yet, so the others can join right away (Marco, 2026-12-07). Resolves to null once the app uses its own host, or to why not.
 */
export async function startOwnHost(): Promise<string | null> {
  try {
    if (isDesktopApp()) {
      await setDesktopHost(true)
      const status = useDesktopHostStore.getState()
      if (!status.running) return status.error ?? 'not running'
      await pairWithOwnDesktopHost()
    } else {
      await startAndroidHost()
      const status = useAndroidHostStore.getState()
      if (!status.running) return status.error ?? 'not running'
    }
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  return useHostUrlStore.getState().url ? null : 'not paired'
}
