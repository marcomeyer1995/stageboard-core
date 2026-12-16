import type { ClickTimeline } from './beatGrid'
import { beatsPerBar } from './metronome'
import type { PracticeLoop } from '../store/usePracticeStateStore'

/** The count-in before A (#1145): `bars` whole bars on the variant's grid, ending on the beat at
 * (or just before) A. `bars` in the result is how many count-in bars the click's timeline needs
 * before bar 1 for it - 0 unless the count-in reaches back before the song's first bar. No grid
 * (no tempo) or 0 bars: no count-in. */
export function loopCountIn(timeline: ClickTimeline | null, startMs: number, bars: number): PracticeLoop['countIn'] {
  if (!timeline || bars <= 0) return undefined
  const anchor = timeline.beatAtOrBefore(startMs)
  const fromBeat = anchor - bars * beatsPerBar(timeline.timeSignatureAt(anchor))
  const bar1PerBar = beatsPerBar(timeline.timeSignatureAt(-1))
  return { fromMs: timeline.timeOfBeat(fromBeat), bars: fromBeat < 0 ? Math.ceil(-fromBeat / bar1PerBar) : 0 }
}
