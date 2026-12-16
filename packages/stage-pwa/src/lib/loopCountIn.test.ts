import { describe, expect, it } from 'vitest'
import { clickTimeline } from './beatGrid'
import { loopCountIn } from './loopCountIn'

// 120 bpm, 4/4: a beat is 500 ms, a bar 2 s; bar 1 at 0:00.
const timeline = clickTimeline({ bpm: 120, timeSignature: '4/4' })

describe('loopCountIn (#1145)', () => {
  it('starts whole bars before A on the grid', () => {
    expect(loopCountIn(timeline, 20_000, 1)).toEqual({ fromMs: 18_000, bars: 0 })
    expect(loopCountIn(timeline, 20_000, 2)).toEqual({ fromMs: 16_000, bars: 0 })
  })

  it('counts to the beat at A when A lies between beats', () => {
    expect(loopCountIn(timeline, 20_200, 1)).toEqual({ fromMs: 18_000, bars: 0 })
  })

  it('reaches back before bar 1 near the song start - the click timeline then needs count-in bars', () => {
    expect(loopCountIn(timeline, 0, 1)).toEqual({ fromMs: -2_000, bars: 1 })
    expect(loopCountIn(timeline, 1_000, 2)).toEqual({ fromMs: -3_000, bars: 2 })
  })

  it('has none without a grid or at 0 bars', () => {
    expect(loopCountIn(null, 20_000, 1)).toBeUndefined()
    expect(loopCountIn(timeline, 20_000, 0)).toBeUndefined()
  })
})
