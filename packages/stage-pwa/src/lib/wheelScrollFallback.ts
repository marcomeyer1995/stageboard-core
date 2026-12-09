import { Capacitor } from '@capacitor/core'

/**
 * Touchpad scrolling for the Android app (#1099). On the Lenovo tablet with its keyboard pack
 * the WebView passes a two-finger swipe to the page as `wheel` events but scrolls only some
 * containers with them (the Prompter yes, the Library and most pages no) - a mouse wheel
 * injected at the same spot does scroll, so the containers are fine; the cause sits inside the
 * WebView.
 *
 * The fallback: for each wheel event, find the nearest vertically scrollable ancestor; one frame
 * later, if its scrollTop has not moved, scroll it by the frame's summed deltaY ourselves. Where the WebView scrolls
 * itself nothing happens, so nothing scrolls twice. Left alone: ctrl+wheel (zoom, see
 * lockViewport), mostly horizontal swipes, and events a widget handled itself (timeline, stage
 * map call preventDefault). Only in the Android app - desktop browsers scroll smoothly, and a
 * smooth scroll that has not started after one frame would be scrolled twice.
 */
export function installWheelScrollFallback(platform: string = Capacitor.getPlatform()): () => void {
  if (platform !== 'android') return () => {}
  // Several wheel events can land in one frame: summed per scroll box, checked once.
  const pending = new Map<HTMLElement, { before: number; delta: number; events: WheelEvent[] }>()
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.defaultPrevented) return
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.deltaY === 0) return
    const scroller = scrollableAncestor(event.target, event.deltaY)
    if (!scroller) return
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * scroller.clientHeight : event.deltaY
    const open = pending.get(scroller)
    if (open) {
      open.delta += delta
      open.events.push(event)
      return
    }
    pending.set(scroller, { before: scroller.scrollTop, delta, events: [event] })
    requestAnimationFrame(() => {
      const entry = pending.get(scroller)
      pending.delete(scroller)
      if (!entry) return
      // A listener that ran after ours may still have taken an event.
      if (entry.events.some((e) => e.defaultPrevented)) return
      if (scroller.scrollTop === entry.before) scroller.scrollTop = entry.before + entry.delta
    })
  }
  // Passive: the native scroll is never held back by us.
  window.addEventListener('wheel', onWheel, { passive: true })
  return () => window.removeEventListener('wheel', onWheel)
}

/** The nearest ancestor that can still scroll in the swipe's direction. */
export function scrollableAncestor(target: EventTarget | null, deltaY: number): HTMLElement | null {
  let el = target instanceof Element ? target : null
  while (el) {
    if (el instanceof HTMLElement && el.scrollHeight > el.clientHeight) {
      const overflowY = getComputedStyle(el).overflowY
      const scrollable = overflowY === 'auto' || overflowY === 'scroll' || el === document.scrollingElement
      const room = deltaY > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0
      if (scrollable && room) return el
    }
    el = el.parentElement
  }
  return null
}
