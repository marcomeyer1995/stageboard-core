import { START_ANIMATION } from './logoDrawing'

/**
 * The start screen (#783, index.html): the logo while the app loads, before any JS. Lifted once the
 * app has something real to show - but not before the logo has come alive once, so the start never
 * cuts its own animation short. A cold start only: the page is not loaded again when the app returns
 * from the background, so this never stands between a musician and the show.
 */

/** How long the start animation runs, including the moment it stands still at the end. */
export const BOOT_ANIMATION_MS = START_ANIMATION.total + START_ANIMATION.hold
/** The longest the lift waits for the animation to be seen through, once the app is ready. */
export const BOOT_DONE_MAX_MS = BOOT_ANIMATION_MS + 1000
/** Never longer than this, whatever the app is waiting for. */
export const BOOT_MAX_MS = 10_000
const FADE_MS = 200

declare global {
  interface Window {
    __sbBootStart?: number
    /** index.html: starts the animation (in the Android app: tells the native cover the page is drawn). */
    __sbBootGo?: () => void
    /**
     * index.html: the animation has been seen through - in the browser when it has run (at once with
     * reduced motion), in the Android app when the native cover that plays it is gone.
     */
    __sbBootDone?: Promise<void>
  }
}

let lifted = false

/** Lifts the start screen as soon as the animation has been seen through (at most BOOT_DONE_MAX_MS later). */
export function hideBootScreen(): void {
  if (lifted) return
  const boot = document.getElementById('sb-boot')
  if (!boot) return
  lifted = true
  performance.mark('sb-boot-ready')
  // Not started yet (the first paint was not reported): start it now, so it can finish.
  if (window.__sbBootStart === undefined) window.__sbBootGo?.()
  let done = false
  const lift = () => {
    if (done) return
    done = true
    performance.mark('sb-boot-lift')
    boot.classList.add('sb-boot-done')
    window.setTimeout(() => boot.remove(), FADE_MS)
  }
  if (!window.__sbBootDone) {
    lift()
    return
  }
  void window.__sbBootDone.then(lift, lift)
  window.setTimeout(lift, BOOT_DONE_MAX_MS)
}

/** The safety net: the start screen never stays longer than BOOT_MAX_MS. */
export function scheduleBootScreenLimit(): void {
  window.setTimeout(hideBootScreen, BOOT_MAX_MS)
}

/** For tests only. */
export function resetBootScreenForTest(): void {
  lifted = false
}
