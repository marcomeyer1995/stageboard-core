import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** What the Android side has committed (DurableStoragePlugin): survives a kill, unlike the WebView's localStorage. */
const committed = new Map<string, string>()
const removed = new Set<string>()
const fakeNative = {
  set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
    committed.set(key, value)
    removed.delete(key)
  }),
  remove: vi.fn(async ({ key }: { key: string }) => {
    committed.delete(key)
    removed.add(key)
  }),
  getAll: vi.fn(async () => ({ values: Object.fromEntries(committed), removed: [...removed] })),
}

/** The helper as the Android app has it - null without it, so these tests also run (and fail) on a branch before #1162. */
const HELPER = './durableStorage'
async function helper(): Promise<typeof import('./durableStorage') | null> {
  return ((await import(/* @vite-ignore */ HELPER).catch(() => null)) as typeof import('./durableStorage') | null)
}

/** Android killed the app before the WebView wrote localStorage to disk: the last writes are gone. */
function killBeforeFlush(): void {
  localStorage.clear()
}

/** The app starts again: main.tsx restores the kept settings before anything reads them. */
async function startAgain(): Promise<void> {
  await (await helper())?.restoreDurableStorage()
}

/** Lets the fire-and-forget native writes finish. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(async () => {
  ;(await helper())?.setDurableNativeForTests(fakeNative)
  committed.clear()
  removed.clear()
  localStorage.clear()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('settings survive a kill right after they were changed (#1162)', () => {
  it('keeps the device name', async () => {
    const { rememberDeviceName, rememberedDeviceName } = await import('./ownDeviceName')
    rememberDeviceName('Bass tablet')
    await settle()
    killBeforeFlush()
    await startAgain()
    expect(rememberedDeviceName()).toBe('Bass tablet')
  })

  it('keeps the device id', async () => {
    const { getDeviceId } = await import('./deviceId')
    const id = getDeviceId()
    await settle()
    killBeforeFlush()
    await startAgain()
    expect(getDeviceId()).toBe(id)
  })

  it('keeps the paired host (a Zustand persist store)', async () => {
    const { useHostUrlStore } = await import('../store/useHostUrlStore')
    useHostUrlStore.getState().setUrl('https://192.168.1.31:8443')
    await settle()
    killBeforeFlush()
    await startAgain()
    expect(JSON.parse(localStorage.getItem('stageboard-host-url') ?? 'null')?.state?.url).toBe('https://192.168.1.31:8443')
  })
})

describe('durableStorage', () => {
  it('writes localStorage at once and commits natively', async () => {
    const { durableSetItem } = await import('./durableStorage')
    durableSetItem('k', 'v')
    expect(localStorage.getItem('k')).toBe('v')
    expect(fakeNative.set).toHaveBeenCalledWith({ key: 'k', value: 'v' })
  })

  it('the committed value wins over an older localStorage copy', async () => {
    const { durableSetItem, restoreDurableStorage } = await import('./durableStorage')
    durableSetItem('trim', '12')
    await settle()
    localStorage.setItem('trim', '3')
    await restoreDurableStorage()
    expect(localStorage.getItem('trim')).toBe('12')
  })

  it('a removed value does not come back from a stale localStorage copy', async () => {
    const { durableRemoveItem, durableSetItem, restoreDurableStorage } = await import('./durableStorage')
    durableSetItem('lang', 'en')
    durableRemoveItem('lang')
    await settle()
    localStorage.setItem('lang', 'en')
    await restoreDurableStorage()
    expect(localStorage.getItem('lang')).toBeNull()
  })

  it('leaves other keys alone', async () => {
    const { restoreDurableStorage } = await import('./durableStorage')
    localStorage.setItem('sb:debug:frames', '1')
    await restoreDurableStorage()
    expect(localStorage.getItem('sb:debug:frames')).toBe('1')
  })

  it('a failed native write keeps localStorage and is logged', async () => {
    const { durableSetItem } = await import('./durableStorage')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeNative.set.mockRejectedValueOnce(new Error('disk full'))
    durableSetItem('k', 'v')
    await settle()
    expect(localStorage.getItem('k')).toBe('v')
    expect(error).toHaveBeenCalledWith(expect.stringContaining('durable-storage-write-failed'))
    error.mockRestore()
  })

  it('the start does not wait forever for the native side', async () => {
    vi.useFakeTimers()
    const { restoreDurableStorage } = await import('./durableStorage')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    fakeNative.getAll.mockImplementationOnce(() => new Promise(() => {}))
    const done = restoreDurableStorage()
    await vi.advanceTimersByTimeAsync(2000)
    await expect(done).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledWith(expect.stringContaining('durable-storage-restore-timeout'))
    error.mockRestore()
  })

  it('in the browser it is plain localStorage', async () => {
    const { durableSetItem, restoreDurableStorage, setDurableNativeForTests } = await import('./durableStorage')
    setDurableNativeForTests(null)
    durableSetItem('k', 'v')
    await restoreDurableStorage()
    expect(localStorage.getItem('k')).toBe('v')
    expect(fakeNative.set).not.toHaveBeenCalled()
    setDurableNativeForTests(fakeNative)
  })
})
