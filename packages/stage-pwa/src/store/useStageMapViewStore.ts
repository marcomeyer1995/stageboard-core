import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CableShape } from 'shared-types'

interface StageMapViewState {
  /** How this device draws the map's cables (#1122). */
  cableShape: CableShape
  setCableShape: (cableShape: CableShape) => void
}

/** How the stage map looks on this device (#1122) - a view setting, not band data. */
export const useStageMapViewStore = create<StageMapViewState>()(
  persist(
    (set) => ({
      cableShape: 'straight',
      setCableShape: (cableShape) => set({ cableShape }),
    }),
    { name: 'stageboard-stage-map-view' },
  ),
)
