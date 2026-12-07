/**
 * An accent colour of one's own on top of the chosen theme (#1077 step 1, docs/15 §8): the palette, and the values the UI tokens
 * take from one colour. Pure - the store applies them.
 *
 * Guard rails (docs/15 §8): no red in the palette (it is kept for faults), the text on the accent is black or white, whichever reads
 * better (never under 4.5 : 1 - the tests check it), and a colour that does not stand out from the theme's background (under 3 : 1)
 * is made darker or lighter until it does (Marco, 2026-12-07: nothing greyed out - every colour works in every design, shown as it
 * will look there).
 */

export type Rgb = readonly [number, number, number]

export type AccentId = 'amber' | 'yellow' | 'orange' | 'pink' | 'violet' | 'indigo' | 'blue' | 'cyan' | 'teal' | 'green' | 'lime' | 'white'

export interface AccentOption {
  id: AccentId
  rgb: Rgb
}

/** The palette: clear, saturated colours that work on the dark stage themes. No red. */
export const ACCENTS: readonly AccentOption[] = [
  { id: 'amber', rgb: [245, 158, 11] },
  { id: 'yellow', rgb: [250, 204, 21] },
  { id: 'orange', rgb: [249, 115, 22] },
  { id: 'pink', rgb: [236, 72, 153] },
  { id: 'violet', rgb: [168, 85, 247] },
  { id: 'indigo', rgb: [129, 140, 248] },
  { id: 'blue', rgb: [59, 130, 246] },
  { id: 'cyan', rgb: [34, 211, 238] },
  { id: 'teal', rgb: [20, 184, 166] },
  { id: 'green', rgb: [34, 197, 94] },
  { id: 'lime', rgb: [132, 204, 22] },
  { id: 'white', rgb: [229, 231, 235] },
]

/** Below this a colour does not stand out from the background (WCAG's minimum for controls). */
export const MIN_ACCENT_CONTRAST = 3
/** The text on the accent (WCAG's minimum for normal text). */
export const MIN_TEXT_CONTRAST = 4.5

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

function channel(value: number): number {
  const c = value / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** Relative luminance (WCAG 2). */
export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** Contrast ratio between two colours (1 to 21). */
export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** The text colour on the accent: black or white, whichever has more contrast. */
export function inkOn(accent: Rgb): Rgb {
  return contrast(accent, BLACK) >= contrast(accent, WHITE) ? BLACK : WHITE
}

function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as unknown as Rgb
}

/** Whether the accent stands out from every given background. */
export function standsOut(accent: Rgb, backgrounds: readonly Rgb[]): boolean {
  return backgrounds.every((bg) => contrast(accent, bg) >= MIN_ACCENT_CONTRAST)
}

/** The token values one accent gives (`--sb-accent`, its hover, the text on it, the second accent), as "r g b" strings. On a light
 * background the hover goes darker, on a dark one lighter. */
export function accentTokens(accent: Rgb, lightBackground: boolean): Record<string, string> {
  const hover = mix(accent, lightBackground ? BLACK : WHITE, 0.25)
  const css = (c: Rgb) => c.join(' ')
  return {
    '--sb-accent': css(accent),
    '--sb-accent-hover': css(hover),
    '--sb-accent-ink': css(inkOn(accent)),
    // One colour of one's own replaces a theme's second hue too (Neon Live's magenta): the person chose one accent.
    '--sb-accent-2': css(accent),
    '--sb-accent-2-hover': css(hover),
  }
}

/** "r g b" (a token's value) as a colour; null when it is not one. */
export function parseRgb(value: string): Rgb | null {
  const parts = value.trim().split(/[\s,]+/).map(Number)
  return parts.length === 3 && parts.every((n) => Number.isFinite(n)) ? (parts as unknown as Rgb) : null
}

export function accentById(id: string | null): AccentOption | null {
  return ACCENTS.find((a) => a.id === id) ?? null
}

/** What is stored: a colour of the palette, or one's own from the colour wheel as "#rrggbb". */
export type AccentChoice = AccentId | `#${string}`

const HEX = /^#[0-9a-f]{6}$/i

export function toHex([r, g, b]: Rgb): `#${string}` {
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

export function fromHex(hex: string): Rgb | null {
  if (!HEX.test(hex)) return null
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb
}

/** A stored value as a choice, or null when it is none (absent, or from an older or broken store). */
export function parseChoice(value: string | null): AccentChoice | null {
  if (!value) return null
  if (accentById(value)) return value as AccentId
  return HEX.test(value) ? (value.toLowerCase() as `#${string}`) : null
}

/** The colour a choice names, as chosen (before it is fitted to a design). */
export function choiceColour(choice: AccentChoice | null): Rgb | null {
  if (!choice) return null
  return accentById(choice)?.rgb ?? fromHex(choice)
}

export function toHsl([r, g, b]: Rgb): [number, number, number] {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255]
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4
  return [h * 60, s, l]
}

export function fromHsl(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)) as unknown as Rgb
}

/** A colour of the wheel: hue in degrees, saturation 0 to 1, at full brightness (white in the middle). */
export function fromWheel(hue: number, saturation: number): Rgb {
  const k = (n: number) => (n + hue / 60) % 6
  const f = (n: number) => 1 - saturation * Math.max(0, Math.min(k(n), 4 - k(n), 1))
  return [f(5), f(3), f(1)].map((v) => Math.round(v * 255)) as unknown as Rgb
}

/** Where a colour sits on the wheel (hue in degrees, saturation 0 to 1) - its brightness aside. */
export function toWheel([r, g, b]: Rgb): { hue: number; saturation: number } {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const [hue] = toHsl([r, g, b])
  return { hue, saturation: max === 0 ? 0 : (max - min) / max }
}

/** Whether the backgrounds are light (the classic design in daylight). */
export function lightBackgrounds(backgrounds: readonly Rgb[]): boolean {
  return backgrounds.length > 0 && backgrounds.every((bg) => luminance(bg) > 0.5)
}

/** The colour made darker (on light backgrounds) or lighter (on dark ones) until it stands out from them - unchanged where it
 * already does, or where nothing is known about the backgrounds. */
export function fitAccent(accent: Rgb, backgrounds: readonly Rgb[]): Rgb {
  if (backgrounds.length === 0 || standsOut(accent, backgrounds)) return accent
  const [h, s, l] = toHsl(accent)
  const step = lightBackgrounds(backgrounds) ? -0.02 : 0.02
  for (let next = l + step; next >= 0 && next <= 1; next += step) {
    const fitted = fromHsl(h, s, next)
    if (standsOut(fitted, backgrounds)) return fitted
  }
  return step < 0 ? [0, 0, 0] : [255, 255, 255]
}
