import { create } from 'zustand'
import { LOOK_TOKENS, lookTokens, parseLook, type LookChoices } from '../lib/lookTokens'
import { accentTokens, choiceColour, fitAccent, lightBackgrounds, parseChoice, parseRgb, type AccentChoice, type Rgb } from '../lib/accentColour'

export type ThemeId = 'default' | 'stage-console' | 'soft-cards' | 'high-contrast' | 'neon-live'
export type LightDark = 'dark' | 'light'

export interface ThemeOption {
  id: ThemeId
  label: string
}

/** The five visual languages from "StageBoard Look and Feel" - see docs/07 section 8. */
export const THEMES: ThemeOption[] = [
  { id: 'default', label: 'Klassisch' },
  { id: 'stage-console', label: 'Stage Console' },
  { id: 'soft-cards', label: 'Soft Cards' },
  { id: 'high-contrast', label: 'High Contrast' },
  { id: 'neon-live', label: 'Neon Live' },
]

const THEME_KEY = 'stageboard-theme-id'
/** The accent colour of one's own (#1077), on top of the theme - absent: the theme's own. */
const ACCENT_KEY = 'stageboard-accent'
/** Corners, shadows and contrast of one's own (#1077 step 2), as JSON - absent: the design's own. */
const LOOK_KEY = 'stageboard-look'
/** Unchanged from before themes existed, so an upgrade keeps a user's light/dark choice. */
const LIGHT_DARK_KEY = 'stageboard-theme'

function readStoredThemeId(): ThemeId {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return THEMES.some((theme) => theme.id === stored) ? (stored as ThemeId) : 'default'
  } catch {
    return 'default'
  }
}

/** Dark is StageBoard's default (stage lighting); light is the explicit opt-in. */
function readStoredLightDark(): LightDark {
  try {
    return localStorage.getItem(LIGHT_DARK_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function readStoredAccent(): AccentChoice | null {
  try {
    return parseChoice(localStorage.getItem(ACCENT_KEY))
  } catch {
    return null
  }
}

/** The theme's own backgrounds (page and cards) as it draws them now - what an accent has to stand out from. Empty where the
 * values cannot be read (tests). */
export function themeBackgrounds(): Rgb[] {
  const style = getComputedStyle(document.documentElement)
  return ['--sb-stage', '--sb-surface'].map((name) => parseRgb(style.getPropertyValue(name))).filter((c): c is Rgb => c !== null)
}

/** The colour as it shows in the design drawn now: darker or lighter where it would not stand out from its background. */
export function accentInDesign(colour: Rgb): Rgb {
  return fitAccent(colour, themeBackgrounds())
}

const ACCENT_TOKENS = Object.keys(accentTokens([0, 0, 0], false))

/** Sets the accent's tokens over the theme's (fitted to its background), or takes them away for the theme's own. */
function applyAccent(choice: AccentChoice | null): void {
  const root = document.documentElement
  for (const name of ACCENT_TOKENS) root.style.removeProperty(name)
  const colour = choiceColour(choice)
  if (!colour) return
  const backgrounds = themeBackgrounds()
  for (const [name, value] of Object.entries(accentTokens(fitAccent(colour, backgrounds), lightBackgrounds(backgrounds)))) root.style.setProperty(name, value)
}

function readStoredLook(): LookChoices {
  try {
    return parseLook(localStorage.getItem(LOOK_KEY))
  } catch {
    return parseLook(null)
  }
}

/** Sets the look's tokens over the design's, or takes them away where the design's own is chosen. */
function applyLook(choices: LookChoices): void {
  const root = document.documentElement
  for (const name of LOOK_TOKENS) root.style.removeProperty(name)
  for (const [name, value] of Object.entries(lookTokens(choices, lightBackgrounds(themeBackgrounds())))) root.style.setProperty(name, value)
}

/**
 * Only the `default` theme has a light variant - the other four were designed for the
 * stage and a light Neon Live or High Contrast was never explored, so they always render
 * dark regardless of the stored light/dark preference.
 */
function applyTheme(themeId: ThemeId, lightDark: LightDark): void {
  const root = document.documentElement
  root.setAttribute('data-theme', themeId)
  root.classList.toggle('light', themeId === 'default' && lightDark === 'light')
  applyAccent(useThemeStore.getState().accent)
  applyLook(useThemeStore.getState().look)
  try {
    localStorage.setItem(THEME_KEY, themeId)
    localStorage.setItem(LIGHT_DARK_KEY, lightDark)
  } catch {
    // Private mode / blocked storage: the toggle still works for this session.
  }
}

interface ThemeState {
  themeId: ThemeId
  lightDark: LightDark
  accent: AccentChoice | null
  look: LookChoices
  setThemeId: (themeId: ThemeId) => void
  /** null: the theme's own accent. */
  setAccent: (accent: AccentChoice | null) => void
  /** One of corners, shadows, contrast - null: the design's own. */
  setLook: (change: Partial<LookChoices>) => void
  toggleLightDark: () => void
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  themeId: readStoredThemeId(),
  lightDark: readStoredLightDark(),
  accent: readStoredAccent(),
  look: readStoredLook(),
  setLook: (change) => {
    const look = { ...get().look, ...change }
    set({ look })
    applyLook(look)
    try {
      if (Object.values(look).some((v) => v !== null)) localStorage.setItem(LOOK_KEY, JSON.stringify(look))
      else localStorage.removeItem(LOOK_KEY)
    } catch {
      // Private mode / blocked storage: the look still applies for this session.
    }
  },
  setAccent: (accent) => {
    set({ accent })
    applyAccent(accent)
    try {
      if (accent) localStorage.setItem(ACCENT_KEY, accent)
      else localStorage.removeItem(ACCENT_KEY)
    } catch {
      // Private mode / blocked storage: the colour still applies for this session.
    }
  },
  setThemeId: (themeId) => {
    applyTheme(themeId, get().lightDark)
    set({ themeId })
  },
  toggleLightDark: () => {
    const next: LightDark = get().lightDark === 'dark' ? 'light' : 'dark'
    applyTheme(get().themeId, next)
    set({ lightDark: next })
  },
}))

/** Applies the stored theme before the first render, so the app never flashes the wrong one. */
export function initTheme(): void {
  const { themeId, lightDark } = useThemeStore.getState()
  document.documentElement.setAttribute('data-theme', themeId)
  document.documentElement.classList.toggle('light', themeId === 'default' && lightDark === 'light')
  applyAccent(useThemeStore.getState().accent)
  applyLook(useThemeStore.getState().look)
}
