import { useEffect, useLayoutEffect, useRef } from 'react'
import { timeToX, type TimelineView } from '../../lib/timeline'
import { useClockStore } from '../../store/useClockStore'

interface TimelinePlayheadProps {
  view: TimelineView
  width: number
  playing: boolean
  testId?: string
}

/**
 * The timeline's playhead line - moves itself on every animation frame from the song clock
 * (Marco, 2026-12-08: "läuft ruckelig"). Before, the whole editor re-rendered every frame only to
 * move this line; now the editor re-renders a few times a second (the time display, following the
 * playhead) and the line writes its own transform (docs/26: picture first, everything else in
 * spare time).
 *
 * Measured on the Lenovo, 2026-12-08: the clock itself runs straight (0.01 px off a line), but a
 * frame's callback runs up to 16 ms after the frame began - so the line is placed at the frame's
 * own time (the rAF timestamp), not at the moment the callback happens to run. (The 30 frames a
 * second seen there came from the click resending its beats, useEditorAudio.ts - with that fixed
 * the display runs at 120 Hz on its own.)
 */
export function TimelinePlayhead({ view, width, playing, testId }: TimelinePlayheadProps) {
  const line = useRef<HTMLDivElement>(null)
  const latest = useRef({ view, width })
  latest.current = { view, width }

  /** `frameAt`: the frame's time (performance.now() clock); the song position is taken back to it. */
  const draw = (frameAt?: number) => {
    const el = line.current
    if (!el) return
    const clock = useClockStore.getState()
    const late = frameAt === undefined || !clock.isRunning ? 0 : Math.max(0, performance.now() - frameAt) * clock.rate
    const x = timeToX(clock.getElapsedMs() - late, latest.current.view)
    const visible = x >= 0 && x <= latest.current.width
    el.style.display = visible ? '' : 'none'
    if (visible) el.style.transform = `translateX(${x}px)`
  }
  const drawRef = useRef(draw)
  drawRef.current = draw

  // After every render (a seek, a zoom, a page turn) and every frame while playing.
  useLayoutEffect(() => drawRef.current())
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = (frameAt: number) => {
      drawRef.current(frameAt)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  return <div ref={line} className="pointer-events-none absolute left-0 top-0 h-full w-0.5 bg-danger will-change-transform" data-testid={testId} />
}
