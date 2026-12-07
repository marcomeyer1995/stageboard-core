/**
 * The look of one's own beyond the accent colour (#1077 step 2, docs/15 §8): corners, shadows, contrast and font, each either the design's
 * own (null) or one's choice over it - as token values. Pure - the theme store applies them.
 */

export type Corners = 'square' | 'soft' | 'round'
export type Shadows = 'off' | 'on'
export type Contrast = 'high'
export type Font = 'system' | 'plex' | 'manrope' | 'archivo' | 'grotesk'

export interface LookChoices {
  corners: Corners | null
  shadows: Shadows | null
  contrast: Contrast | null
  font: Font | null
}

export const NO_LOOK: LookChoices = { corners: null, shadows: null, contrast: null, font: null }

/** The values the designs use today: square like Stage Console, soft like Klassisch, round like Soft Cards. */
const CORNERS: Record<Corners, Record<string, string>> = {
  square: { '--sb-radius': '0px', '--sb-radius-sm': '0px', '--sb-radius-pill': '0px' },
  soft: { '--sb-radius': '0.5rem', '--sb-radius-sm': '0.25rem', '--sb-radius-pill': '9999px' },
  round: { '--sb-radius': '1.25rem', '--sb-radius-sm': '0.875rem', '--sb-radius-pill': '9999px' },
}

const SHADOWS: Record<Shadows, Record<string, string>> = {
  off: { '--sb-shadow': 'none' },
  on: { '--sb-shadow': '0 10px 28px rgba(0, 0, 0, 0.28)' },
}

const SYSTEM_SANS = 'ui-sans-serif, system-ui, -apple-system, sans-serif'
const SYSTEM_MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace'

/**
 * The fonts the designs use (shipped with the app, main.tsx), body and mono face as each design pairs them:
 * Plex with Plex Mono like Stage Console, the others in one face like their designs.
 */
export const FONTS: Record<Font, { body: string; mono: string }> = {
  system: { body: SYSTEM_SANS, mono: SYSTEM_MONO },
  plex: { body: '"IBM Plex Sans Variable", ui-sans-serif, sans-serif', mono: '"IBM Plex Mono", ui-monospace, monospace' },
  manrope: { body: '"Manrope Variable", ui-sans-serif, sans-serif', mono: '"Manrope Variable", ui-sans-serif, sans-serif' },
  archivo: { body: '"Archivo Variable", ui-sans-serif, sans-serif', mono: '"Archivo Variable", ui-sans-serif, sans-serif' },
  grotesk: { body: '"Space Grotesk Variable", ui-sans-serif, sans-serif', mono: '"Space Grotesk Variable", ui-sans-serif, sans-serif' },
}

function fontTokens(font: Font): Record<string, string> {
  return { '--sb-font-body': FONTS[font].body, '--sb-font-mono': FONTS[font].mono }
}

/** High contrast: secondary text close to the main text, lines clearly visible - on a dark or a light background. */
function highContrast(light: boolean): Record<string, string> {
  return light
    ? { '--sb-ink-soft': '24 24 27', '--sb-ink-muted': '39 39 42', '--sb-ink-faint': '63 63 70', '--sb-line': 'rgba(0, 0, 0, 0.35)' }
    : { '--sb-ink-soft': '244 244 245', '--sb-ink-muted': '228 228 231', '--sb-ink-faint': '212 212 216', '--sb-line': 'rgba(255, 255, 255, 0.35)' }
}

/** Every token any choice can set - what is taken away again before the choices are applied. */
export const LOOK_TOKENS: readonly string[] = [
  ...new Set([...Object.values(CORNERS), ...Object.values(SHADOWS), highContrast(true), highContrast(false), fontTokens('system')].flatMap((t) => Object.keys(t))),
]

/** The token values the choices give, over the design (`light`: its background is light). */
export function lookTokens(choices: LookChoices, light: boolean): Record<string, string> {
  return {
    ...(choices.corners ? CORNERS[choices.corners] : {}),
    ...(choices.shadows ? SHADOWS[choices.shadows] : {}),
    ...(choices.contrast === 'high' ? highContrast(light) : {}),
    ...(choices.font ? fontTokens(choices.font) : {}),
  }
}

/** The choices in a stored object, each null where it is absent or unknown. */
export function lookFrom(raw: Partial<Record<keyof LookChoices, unknown>>): LookChoices {
  return {
    corners: raw.corners === 'square' || raw.corners === 'soft' || raw.corners === 'round' ? raw.corners : null,
    shadows: raw.shadows === 'off' || raw.shadows === 'on' ? raw.shadows : null,
    contrast: raw.contrast === 'high' ? 'high' : null,
    font: typeof raw.font === 'string' && raw.font in FONTS ? (raw.font as Font) : null,
  }
}

/** Stored choices, or none of them where the store is absent, old or broken. */
export function parseLook(value: string | null): LookChoices {
  try {
    const raw: unknown = JSON.parse(value ?? '{}')
    return typeof raw === 'object' && raw !== null ? lookFrom(raw) : NO_LOOK
  } catch {
    return NO_LOOK
  }
}
