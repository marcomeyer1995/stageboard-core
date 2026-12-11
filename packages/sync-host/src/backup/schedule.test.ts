import { describe, expect, it } from 'vitest'
import { dailyDue } from './schedule.js'

describe('dailyDue (#363)', () => {
  it('after its time when nothing ran since - also catching up later the same day', () => {
    expect(dailyDue('04:00', null, new Date('2026-10-09T03:59:00'))).toBe(false)
    expect(dailyDue('04:00', null, new Date('2026-10-09T04:00:30'))).toBe(true)
    expect(dailyDue('04:00', '2026-10-09T04:00:31', new Date('2026-10-09T09:00:00'))).toBe(false)
    expect(dailyDue('04:00', '2026-10-08T04:00:31', new Date('2026-10-09T11:00:00'))).toBe(true)
  })
})
