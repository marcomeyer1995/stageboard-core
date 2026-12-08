import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimelinePlayhead } from './TimelinePlayhead'
import { useClockStore } from '../../store/useClockStore'

describe('TimelinePlayhead', () => {
  afterEach(() => {
    vi.useRealTimers()
    useClockStore.getState().reset()
  })

  it('sits at the clock position on render', () => {
    useClockStore.getState().seek(2000)
    render(<TimelinePlayhead view={{ startMs: 0, msPerPx: 10 }} width={500} playing={false} testId="ph" />)
    expect(screen.getByTestId('ph').style.transform).toBe('translateX(200px)')
  })

  it('hides outside the view', () => {
    useClockStore.getState().seek(9000)
    render(<TimelinePlayhead view={{ startMs: 0, msPerPx: 10 }} width={500} playing={false} testId="ph" />)
    expect(screen.getByTestId('ph').style.display).toBe('none')
  })

  it('moves by itself while playing, without a new render', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] })
    useClockStore.getState().seek(0)
    useClockStore.getState().start()
    render(<TimelinePlayhead view={{ startMs: 0, msPerPx: 10 }} width={500} playing testId="ph" />)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    const x = Number(/translateX\(([\d.]+)px\)/.exec(screen.getByTestId('ph').style.transform)?.[1])
    expect(x).toBeGreaterThan(95)
    expect(x).toBeLessThanOrEqual(100)
  })
})
