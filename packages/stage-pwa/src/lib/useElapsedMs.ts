import { useEffect, useState } from 'react'
import { useClockStore } from '../store/useClockStore'

/**
 * Ticks the calling component with the Master-Clock's current elapsed time.
 * Subscribes directly to accumulatedMs/startedAt (not just isRunning) so a
 * seek() while stopped is reflected immediately, and additionally re-renders
 * while running: every `everyMs` (0: every animation frame).
 *
 * A big component should tick slowly and let what moves smoothly read the clock itself
 * (TimelinePlayhead.tsx, useFrameLoop.ts): re-rendering the timeline editor every frame made the
 * timeline editor redo its whole layout 60 times a second for one line (2026-12-08).
 */
export function useElapsedMs(everyMs = 0): number {
  const accumulatedMs = useClockStore((state) => state.accumulatedMs)
  const startedAt = useClockStore((state) => state.startedAt)
  const isRunning = useClockStore((state) => state.isRunning)
  const rate = useClockStore((state) => state.rate)
  const [, forceTick] = useState(0)

  useEffect(() => {
    if (!isRunning) return
    if (everyMs > 0) {
      const timer = setInterval(() => forceTick((n) => n + 1), everyMs)
      return () => clearInterval(timer)
    }
    let frame: number
    const tick = () => {
      forceTick((n) => n + 1)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [isRunning, everyMs])

  if (!isRunning || startedAt === null) return accumulatedMs
  // At the clock's rate - slowed down in the Timeline, the playhead must not run ahead of the
  // track and snap back at every position update (Marco, 2026-10-15).
  return accumulatedMs + (Date.now() - startedAt) * rate
}
