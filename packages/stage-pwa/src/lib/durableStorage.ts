import { Capacitor, registerPlugin } from '@capacitor/core'
import type { StateStorage } from 'zustand/middleware'

/**
 * Settings that must survive the app being killed (#1162). The Android WebView writes localStorage to disk lazily: a value set in the
 * last seconds before Android kills the process (memory, battery saver, swiping the app away) can be lost - a trim or mix falls back,
 * a lost device id makes the device look like a new one. In the Android app every write through here is also committed to native
 * storage (DurableStoragePlugin, SharedPreferences); at start `restoreDurableStorage` takes those values back into localStorage before
 * anything reads it, so all readers stay synchronous. In the browser and the desktop app it is plain localStorage.
 *
 * What goes through here: the device's identity and name, the paired host and bands, the Android host's role and codes, output route
 * and latency trim, the mix, pedals, language and design. Debug switches and UI state (open panels, zoom, sort order) stay plain
 * localStorage - losing them costs nothing.
 */

interface DurableStorageNative {
  set(options: { key: string; value: string }): Promise<void>
  remove(options: { key: string }): Promise<void>
  getAll(): Promise<{ values: Record<string, string>; removed: string[] }>
}

let native: DurableStorageNative | null = Capacitor.isNativePlatform() ? registerPlugin<DurableStorageNative>('DurableStorage') : null

/** Tests only: the native side, or null for the browser. */
export function setDurableNativeForTests(next: DurableStorageNative | null): void {
  native = next
}

function reportFailure(key: string, error: unknown): void {
  console.error(JSON.stringify({ event: 'durable-storage-write-failed', key, error: String(error) }))
}

/** localStorage.setItem, and in the Android app also committed natively. */
export function durableSetItem(key: string, value: string): void {
  localStorage.setItem(key, value)
  native?.set({ key, value }).catch((error: unknown) => reportFailure(key, error))
}

/** localStorage.removeItem, and in the Android app also removed natively (it does not come back at the next start). */
export function durableRemoveItem(key: string): void {
  localStorage.removeItem(key)
  native?.remove({ key }).catch((error: unknown) => reportFailure(key, error))
}

/** For Zustand's `persist`: `createJSONStorage(() => durableStateStorage)`. */
export const durableStateStorage: StateStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: durableSetItem,
  removeItem: durableRemoveItem,
}

/** The start never waits longer than this for the native side. */
const RESTORE_LIMIT_MS = 2000

/**
 * Takes the natively kept values back into localStorage - they are the committed ones, a localStorage copy may be older or gone.
 * Must run before the app's modules read localStorage (main.tsx loads the app after it). Never rejects.
 */
export async function restoreDurableStorage(): Promise<void> {
  if (!native) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const kept = await Promise.race([
      native.getAll(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), RESTORE_LIMIT_MS)
      }),
    ])
    if (!kept) {
      console.error(JSON.stringify({ event: 'durable-storage-restore-timeout', limitMs: RESTORE_LIMIT_MS }))
      return
    }
    for (const [key, value] of Object.entries(kept.values)) {
      if (localStorage.getItem(key) !== value) localStorage.setItem(key, value)
    }
    for (const key of kept.removed) localStorage.removeItem(key)
  } catch (error) {
    console.error(JSON.stringify({ event: 'durable-storage-restore-failed', error: String(error) }))
  } finally {
    clearTimeout(timer)
  }
}
