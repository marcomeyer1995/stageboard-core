import { durableSetItem } from '../lib/durableStorage'
import { create } from 'zustand'

/**
 * The device's text size (Marco, 2026-12-08): ONE setting per device, in percent. It scales
 *
 * - the app's own pages (System, Bibliothek, menus, dialogs): the root font size - Tailwind and
 *   the --sb-* sizes are in rem, so text, gaps and controls grow together and nothing breaks;
 * - the widgets' base size (`baseFontSize`, px): every widget multiplies it by its own ratio from
 *   its "⋯" menu (contentFontSizeConfig.ts) - a huge prompter is set there, not here.
 *
 * Before, the setting was the widgets' base size in px only, and named so that nobody could tell
 * it changed nothing else. Never below 100 %: the stage floors (text >= 16 px, touch >= 48 px)
 * are the 100 % sizes. Device-local, like useThemeStore.ts.
 *
 * Widgets size by content, not by auto-fit (Marco, 2026-09-14, see the widget-font-autofit
 * memory): content that keeps scrolling is the point, not something to shrink away.
 */
export const DEFAULT_TEXT_SCALE = 100
export const MIN_TEXT_SCALE = 100
export const MAX_TEXT_SCALE = 250
export const TEXT_SCALE_STEP = 10
/** The widgets' base size at 100 %. */
export const BASE_CONTENT_FONT_SIZE = 18

const STORAGE_KEY = 'stageboard-text-scale'

const clamp = (scale: number) => Math.min(MAX_TEXT_SCALE, Math.max(MIN_TEXT_SCALE, Math.round(scale / TEXT_SCALE_STEP) * TEXT_SCALE_STEP))
const baseFor = (scale: number) => Math.round((BASE_CONTENT_FONT_SIZE * scale) / 100)

function readStored(): number {
  try {
    const stored = Number(localStorage.getItem(STORAGE_KEY))
    return Number.isFinite(stored) && stored > 0 ? clamp(stored) : DEFAULT_TEXT_SCALE
  } catch {
    return DEFAULT_TEXT_SCALE
  }
}

/** The app's pages follow the root font size (everything in rem). 100 % leaves the browser's own size alone. */
function applyToRoot(scale: number): void {
  if (typeof document === 'undefined') return
  document.documentElement.style.fontSize = scale === 100 ? '' : `${scale}%`
}

interface ContentFontSizeState {
  /** Percent, MIN_TEXT_SCALE..MAX_TEXT_SCALE. */
  textScale: number
  /** The widgets' base size in px, derived from `textScale`. */
  baseFontSize: number
  setTextScale: (scale: number) => void
}

const initial = readStored()
applyToRoot(initial)

export const useContentFontSizeStore = create<ContentFontSizeState>((set) => ({
  textScale: initial,
  baseFontSize: baseFor(initial),
  setTextScale: (scale) => {
    const clamped = clamp(scale)
    try {
      durableSetItem(STORAGE_KEY, String(clamped))
    } catch {
      // Private mode / blocked storage: the setting still works for this session.
    }
    applyToRoot(clamped)
    set({ textScale: clamped, baseFontSize: baseFor(clamped) })
  },
}))
