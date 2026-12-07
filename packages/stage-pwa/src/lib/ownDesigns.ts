import { parseChoice, type AccentChoice, type Rgb } from './accentColour'
import { isTint, type Background, type Tint } from './backgroundTokens'
import { NO_LOOK, lookFrom, type Corners, type Font, type LookChoices, type Shadows } from './lookTokens'

/** The five built-in visual languages (docs/07 §8) - each an own design starts from. */
export type ThemeId = 'default' | 'stage-console' | 'soft-cards' | 'high-contrast' | 'neon-live'

export const THEME_IDS: readonly ThemeId[] = ['default', 'stage-console', 'soft-cards', 'high-contrast', 'neon-live']

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

/**
 * What each built-in design draws itself (index.css, checked by ownDesigns.test.ts) - shown as chosen in the design editor where an
 * own design keeps its base's value. Neon Live's 1rem corners and cyan glow read as "round" and "on", its violet gradient as a dark
 * violet tint, Soft Cards' blue-grey as a dark cool one; the accent is the dark mode's.
 */
export const BASE_LOOK: Record<ThemeId, { background: Background; tint: Tint; corners: Corners; shadows: Shadows; font: Font; accent: Rgb }> = {
  default: { background: 'black', tint: 'neutral', corners: 'soft', shadows: 'off', font: 'system', accent: [245, 158, 11] },
  'stage-console': { background: 'black', tint: 'neutral', corners: 'square', shadows: 'off', font: 'plex', accent: [202, 138, 4] },
  'soft-cards': { background: 'dark', tint: 'cool', corners: 'round', shadows: 'on', font: 'manrope', accent: [251, 146, 60] },
  'high-contrast': { background: 'black', tint: 'neutral', corners: 'square', shadows: 'off', font: 'archivo', accent: [250, 204, 21] },
  'neon-live': { background: 'dark', tint: '#8b5cf6', corners: 'round', shadows: 'on', font: 'grotesk', accent: [34, 211, 238] },
}

/**
 * What a design draws: a built-in design as its base, and over it backgrounds (brightness and tint), the accent colour, corners,
 * shadows, contrast and font - each null where the base's own is kept.
 */
export interface DesignLook extends LookChoices {
  base: ThemeId
  background: Background | null
  tint: Tint | null
  accent: AccentChoice | null
}

/** An own design (#1077): named, stored in the band (`designs:` documents) - every member can pick it on their device. */
export interface OwnDesign extends DesignLook {
  id: string
  name: string
}

/** A built-in design as it is, nothing over it. */
export function builtInLook(base: ThemeId): DesignLook {
  return { base, background: null, tint: null, accent: null, ...NO_LOOK }
}

/** An own design from stored data, or null where it is broken (a document from elsewhere, an older shape). */
export function parseOwnDesign(raw: unknown): OwnDesign | null {
  if (typeof raw !== 'object' || raw === null) return null
  const doc = raw as Record<string, unknown>
  if (typeof doc.id !== 'string' || !doc.id || typeof doc.name !== 'string' || !isThemeId(doc.base)) return null
  return {
    id: doc.id,
    name: doc.name,
    base: doc.base,
    background: doc.background === 'black' || doc.background === 'dark' || doc.background === 'light' ? doc.background : null,
    tint: isTint(doc.tint) ? doc.tint : null,
    accent: typeof doc.accent === 'string' ? parseChoice(doc.accent) : null,
    ...lookFrom(doc),
  }
}

/** The look part of a design (what is drawn), without its name and id. */
export function lookOf(design: DesignLook): DesignLook {
  return { base: design.base, background: design.background, tint: design.tint, accent: design.accent, corners: design.corners, shadows: design.shadows, contrast: design.contrast, font: design.font }
}

export function sameLook(a: DesignLook, b: DesignLook): boolean {
  return JSON.stringify(lookOf(a)) === JSON.stringify(lookOf(b))
}
