import { describe, expect, it } from 'vitest'
describe('practiceStretched (#683)', () => {
  it('a slowed trainer session counts as a whole, also its 100 % passes', async () => {
    const { practiceStretched } = await import('./usePracticeStateStore')
    expect(practiceStretched(undefined)).toBe(false)
    expect(practiceStretched({ playbackRate: 1, playbackLoop: null } as never)).toBe(false)
    expect(practiceStretched({ playbackRate: 0.75 } as never)).toBe(true)
    expect(practiceStretched({ playbackRate: 1, playbackLoop: { startMs: 0, endMs: 1000, rates: [1, 0.8] } } as never)).toBe(true)
  })
})
