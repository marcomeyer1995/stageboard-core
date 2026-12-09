import { afterEach, describe, expect, it, vi } from 'vitest'
import { installWheelScrollFallback } from './wheelScrollFallback'

/** A scroll box happy-dom can measure: 100 px tall, 1000 px of content. */
function scrollBox(): { box: HTMLDivElement; item: HTMLDivElement } {
  const box = document.createElement('div')
  box.style.overflowY = 'auto'
  Object.defineProperty(box, 'clientHeight', { configurable: true, value: 100 })
  Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 1000 })
  const item = document.createElement('div')
  box.appendChild(item)
  document.body.appendChild(box)
  return { box, item }
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
let uninstall = () => {}
afterEach(() => {
  uninstall()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('wheel scroll fallback (#1099)', () => {
  it('scrolls the nearest scroll box when the WebView did not', async () => {
    uninstall = installWheelScrollFallback('android')
    const { box, item } = scrollBox()
    item.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }))
    await frame()
    expect(box.scrollTop).toBe(20)
  })

  it('several events in one frame add up', async () => {
    uninstall = installWheelScrollFallback('android')
    const { box, item } = scrollBox()
    for (let i = 0; i < 5; i++) item.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }))
    await frame()
    expect(box.scrollTop).toBe(100)
  })

  it('leaves a box alone that the WebView scrolled itself - nothing twice', async () => {
    uninstall = installWheelScrollFallback('android')
    const { box, item } = scrollBox()
    item.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }))
    box.scrollTop = 20 // the native scroll, before the next frame
    await frame()
    expect(box.scrollTop).toBe(20)
  })

  it('skips ctrl+wheel, horizontal swipes and events a widget handled', async () => {
    uninstall = installWheelScrollFallback('android')
    const { box, item } = scrollBox()
    // happy-dom's WheelEvent ignores ctrlKey in its init - set on the event itself.
    const zoom = new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true })
    Object.defineProperty(zoom, 'ctrlKey', { value: true })
    item.dispatchEvent(zoom)
    item.dispatchEvent(new WheelEvent('wheel', { deltaX: 30, deltaY: 5, bubbles: true, cancelable: true }))
    item.addEventListener('wheel', (event) => event.preventDefault(), { once: true })
    item.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }))
    await frame()
    expect(box.scrollTop).toBe(0)
  })

  it('does nothing outside the Android app (desktop scrolls smoothly by itself)', async () => {
    uninstall = installWheelScrollFallback('web')
    const { box, item } = scrollBox()
    item.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }))
    await frame()
    expect(box.scrollTop).toBe(0)
  })
})
