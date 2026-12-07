import { contrast, fromHex, fromHsl, MIN_TEXT_CONTRAST, toHsl, type Rgb } from './accentColour'

/**
 * Backgrounds and text colours of an own design (#1077, Marco 2026-12-07: "a few controls"): how bright the backgrounds are and a
 * tint, and from these every surface, control and text colour - computed, so text always reads (the faintest text at 4.5 : 1 or
 * more on every surface it sits on). Pure - the theme store applies them.
 */

export type Background = 'black' | 'dark' | 'light'
export type Tint = 'neutral' | 'warm' | 'cool' | `#${string}`

export const BACKGROUNDS: readonly Background[] = ['black', 'dark', 'light']
export const TINTS: readonly Exclude<Tint, `#${string}`>[] = ['neutral', 'warm', 'cool']

/** Lightness (HSL, 0-1) of each role per brightness. Black keeps the page truly black (OLED, stage); dark lifts it a little. */
const LEVELS: Record<Background, Record<string, number>> = {
  black: { stage: 0, surface: 0.09, control: 0.15, controlHover: 0.25, controlStrong: 0.25, controlStrongHover: 0.32, ink: 1, inkSoft: 0.84, inkMuted: 0.66, inkFaint: 0.6 },
  dark: { stage: 0.08, surface: 0.13, control: 0.17, controlHover: 0.23, controlStrong: 0.23, controlStrongHover: 0.29, ink: 0.96, inkSoft: 0.8, inkMuted: 0.7, inkFaint: 0.64 },
  light: { stage: 0.96, surface: 1, control: 0.9, controlHover: 0.84, controlStrong: 0.84, controlStrongHover: 0.66, ink: 0.1, inkSoft: 0.25, inkMuted: 0.32, inkFaint: 0.38 },
}

/** Hue and saturation of a tint: none for neutral, a little for warm and cool, an own colour's hue kept quiet. */
export function tintOf(tint: Tint): { hue: number; saturation: number } {
  if (tint === 'neutral') return { hue: 0, saturation: 0 }
  if (tint === 'warm') return { hue: 30, saturation: 0.14 }
  if (tint === 'cool') return { hue: 220, saturation: 0.16 }
  const colour = fromHex(tint)
  if (!colour) return { hue: 0, saturation: 0 }
  const [hue, saturation] = toHsl(colour)
  return { hue, saturation: Math.min(0.35, saturation * 0.4) }
}

const triple = (c: Rgb) => c.join(' ')

/** The background and text tokens for a brightness and tint. */
export function backgroundTokens(background: Background, tint: Tint): Record<string, string> {
  const { hue, saturation } = tintOf(tint)
  const level = LEVELS[background]
  const light = background === 'light'
  // Surfaces carry the tint; at pure black or white there is no room for it.
  const surface = (l: number): Rgb => fromHsl(hue, l <= 0 || l >= 1 ? 0 : saturation, l)
  const ink = (l: number): Rgb => fromHsl(hue, saturation * 0.35, l)
  const backgrounds = [surface(level.stage!), surface(level.surface!), surface(level.control!)]
  // The faintest text must read on every surface it sits on: moved away from them until it does.
  let faint = level.inkFaint!
  while (backgrounds.some((bg) => contrast(ink(faint), bg) < MIN_TEXT_CONTRAST) && faint > 0 && faint < 1) faint += light ? -0.02 : 0.02
  return {
    'color-scheme': light ? 'light' : 'dark',
    '--sb-stage': triple(backgrounds[0]!),
    '--sb-stage-image': 'none',
    '--sb-surface': triple(backgrounds[1]!),
    '--sb-control': triple(backgrounds[2]!),
    '--sb-control-hover': triple(surface(level.controlHover!)),
    '--sb-control-strong': triple(surface(level.controlStrong!)),
    '--sb-control-strong-hover': triple(surface(level.controlStrongHover!)),
    '--sb-ink': triple(ink(level.ink!)),
    '--sb-ink-soft': triple(ink(level.inkSoft!)),
    '--sb-ink-muted': triple(ink(level.inkMuted!)),
    '--sb-ink-faint': triple(ink(faint)),
    '--sb-line': light ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)',
    // On light backgrounds the meaning colours need their darker, readable variants (as the classic design's light mode).
    ...(light
      ? { '--sb-danger': '220 38 38', '--sb-warn': '180 83 9', '--sb-warn-ink': '255 255 255', '--sb-ok': '21 128 61', '--sb-ok-ink': '255 255 255' }
      : { '--sb-danger': '239 68 68', '--sb-warn': '245 158 11', '--sb-warn-ink': '0 0 0', '--sb-ok': '34 197 94', '--sb-ok-ink': '0 0 0' }),
  }
}

/** Every token a brightness and tint can set - what is taken away again before a design is drawn. */
export const BACKGROUND_TOKENS: readonly string[] = Object.keys(backgroundTokens('light', 'neutral'))

export function isTint(value: unknown): value is Tint {
  return value === 'neutral' || value === 'warm' || value === 'cool' || (typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value))
}
