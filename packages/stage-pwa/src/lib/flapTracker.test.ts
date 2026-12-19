import { describe, expect, it } from 'vitest'
import { FlapTracker } from './flapTracker'

const MIN = 60_000

describe('FlapTracker (#1036)', () => {
  it('three drops inside the window mark the key unstable - also while it is there again', () => {
    const f = new FlapTracker()
    let t = 0
    f.observe('usb', true, t)
    for (let i = 1; i <= 3; i++) {
      t += 10_000
      f.observe('usb', false, t)
      expect(f.unstable('usb', t)).toBe(i >= 3)
      t += 10_000
      f.observe('usb', true, t)
    }
    expect(f.unstable('usb', t)).toBe(true)
    expect([...f.unstableKeys(t)]).toEqual(['usb'])
  })

  it('one or two drops are no flapping; repeated looks at the same state count once', () => {
    const f = new FlapTracker()
    f.observe('usb', true, 0)
    f.observe('usb', false, 1000)
    f.observe('usb', false, 2000)
    f.observe('usb', true, 3000)
    f.observe('usb', false, 4000)
    expect(f.unstable('usb', 5000)).toBe(false)
  })

  it('a key that is gone from the start, or unknown, never counts; unknown changes nothing', () => {
    const f = new FlapTracker()
    f.observe('a', false, 0)
    f.observe('a', true, 1)
    f.observe('a', null, 2)
    f.observe('a', false, 3)
    expect(f.unstable('a', 4)).toBe(false)
    // there -> unknown (device offline) -> gone is still one drop, not a flap of its own
    f.observe('b', true, 0)
    f.observe('b', null, 1)
    f.observe('b', false, 2)
    expect(f.unstable('b', 3)).toBe(false)
  })

  it('drops older than the window are forgotten, so unstable clears after a calm period', () => {
    const f = new FlapTracker()
    f.observe('usb', true, 0)
    for (const t of [1000, 3000, 5000]) {
      f.observe('usb', false, t)
      f.observe('usb', true, t + 500)
    }
    expect(f.unstable('usb', 6000)).toBe(true)
    expect(f.unstable('usb', 11 * MIN)).toBe(false)
  })
})
