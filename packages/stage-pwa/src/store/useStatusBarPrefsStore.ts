import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_STATUS_BAR_ORDER, normalizeStatusBarOrder, type StatusBarItem } from '../lib/statusBarItems'

interface StatusBarPrefs {
  /** Most important first - the bar gives items up from the end when room runs out. */
  order: StatusBarItem[]
  /** Never shown on this device, room or not. */
  hidden: StatusBarItem[]
  /** The bar's size on this device in percent (Marco, 2026-12-09): the whole bar - height,
   * text, buttons - grows with it. Never below 100 %: its buttons are the stage floor (48 px). */
  sizePercent: number
  setSizePercent: (percent: number) => void
  move: (item: StatusBarItem, by: -1 | 1) => void
  setShown: (item: StatusBarItem, shown: boolean) => void
  reset: () => void
}

/** The status bar's size slider: 100-200 % in steps of 5. */
export const STATUS_BAR_SIZE = { min: 100, max: 200, step: 5, default: 100 } as const

export function clampStatusBarSize(percent: number): number {
  if (!Number.isFinite(percent)) return STATUS_BAR_SIZE.default
  return Math.min(STATUS_BAR_SIZE.max, Math.max(STATUS_BAR_SIZE.min, Math.round(percent / STATUS_BAR_SIZE.step) * STATUS_BAR_SIZE.step))
}

/** The status bar's ranking and size on this device (lib/statusBarItems.ts) - a per-device view setting. */
export const useStatusBarPrefsStore = create<StatusBarPrefs>()(
  persist(
    (set, get) => ({
      order: [...DEFAULT_STATUS_BAR_ORDER],
      hidden: [],
      sizePercent: STATUS_BAR_SIZE.default,
      setSizePercent: (percent) => set({ sizePercent: clampStatusBarSize(percent) }),
      move: (item, by) => {
        const order = [...get().order]
        const from = order.indexOf(item)
        const to = from + by
        if (from < 0 || to < 0 || to >= order.length) return
        order.splice(from, 1)
        order.splice(to, 0, item)
        set({ order })
      },
      setShown: (item, shown) => {
        const hidden = get().hidden.filter((h) => h !== item)
        set({ hidden: shown ? hidden : [...hidden, item] })
      },
      reset: () => set({ order: [...DEFAULT_STATUS_BAR_ORDER], hidden: [], sizePercent: STATUS_BAR_SIZE.default }),
    }),
    {
      name: 'stageboard-status-bar',
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Pick<StatusBarPrefs, 'order' | 'hidden' | 'sizePercent'>>
        return {
          ...current,
          order: normalizeStatusBarOrder(stored.order),
          hidden: (stored.hidden ?? []).filter((h) => normalizeStatusBarOrder([]).includes(h)),
          sizePercent: clampStatusBarSize(stored.sizePercent ?? STATUS_BAR_SIZE.default),
        }
      },
    },
  ),
)
