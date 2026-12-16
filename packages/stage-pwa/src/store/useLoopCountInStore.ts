import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** Bars the loop trainer counts in before A (#1145): 0 is off. */
export const LOOP_COUNT_IN = { min: 0, max: 4, default: 1 } as const

interface LoopCountInStore {
  bars: number
  setBars: (bars: number) => void
}

const clamp = (bars: number) => Math.min(LOOP_COUNT_IN.max, Math.max(LOOP_COUNT_IN.min, Math.round(bars)))

/** How many bars this device's loop trainer counts in with the click before A - a per-device
 * habit, the same for every song, so it is kept across restarts. */
export const useLoopCountInStore = create<LoopCountInStore>()(
  persist(
    (set) => ({
      bars: LOOP_COUNT_IN.default,
      setBars: (bars) => set({ bars: clamp(bars) }),
    }),
    {
      name: 'stageboard-loop-count-in',
      merge: (persisted, current) => ({ ...current, bars: clamp((persisted as { bars?: number } | undefined)?.bars ?? LOOP_COUNT_IN.default) }),
    },
  ),
)
