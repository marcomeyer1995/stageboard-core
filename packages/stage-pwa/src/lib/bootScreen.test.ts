import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOOT_DONE_MAX_MS, BOOT_MAX_MS, hideBootScreen, resetBootScreenForTest, scheduleBootScreenLimit } from './bootScreen'

const boot = () => document.getElementById('sb-boot')
const lifted = () => boot()?.classList.contains('sb-boot-done') === true

/** What index.html sets up: the animation started, and a promise for "seen through". */
function startScreen() {
  let finish = () => {}
  window.__sbBootDone = new Promise<void>((resolve) => { finish = resolve })
  window.__sbBootStart = performance.now()
  window.__sbBootGo = vi.fn()
  return { finish: () => finish() }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  resetBootScreenForTest()
  document.body.innerHTML = '<div id="sb-boot"></div>'
})

afterEach(() => {
  vi.useRealTimers()
  window.__sbBootDone = undefined
  window.__sbBootStart = undefined
  window.__sbBootGo = undefined
})

describe('the start screen (#783)', () => {
  it('waits until the animation has been seen through, then lifts and goes', async () => {
    const screen = startScreen()
    hideBootScreen()
    await vi.advanceTimersByTimeAsync(500)
    expect(lifted()).toBe(false)
    screen.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(lifted()).toBe(true)
    await vi.advanceTimersByTimeAsync(250)
    expect(boot()).toBeNull()
  })

  it('does not wait for an animation that never finishes', async () => {
    startScreen()
    hideBootScreen()
    await vi.advanceTimersByTimeAsync(BOOT_DONE_MAX_MS)
    expect(lifted()).toBe(true)
  })

  it('starts the animation when its first paint was never reported, so it can finish', () => {
    startScreen()
    window.__sbBootStart = undefined
    hideBootScreen()
    expect(window.__sbBootGo).toHaveBeenCalledOnce()
  })

  it('lifts at once without index.html (nothing to wait for)', () => {
    hideBootScreen()
    expect(lifted()).toBe(true)
  })

  it('never stays longer than its limit', async () => {
    startScreen().finish()
    scheduleBootScreenLimit()
    await vi.advanceTimersByTimeAsync(BOOT_MAX_MS - 10)
    expect(lifted()).toBe(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(lifted()).toBe(true)
  })

  it('does nothing when there is no start screen (tests, or already gone)', () => {
    document.body.innerHTML = ''
    expect(() => hideBootScreen()).not.toThrow()
  })
})
