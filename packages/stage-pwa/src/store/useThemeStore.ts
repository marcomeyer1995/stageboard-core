import { durableRemoveItem, durableSetItem } from '../lib/durableStorage'
import { create } from 'zustand'
import { BACKGROUND_TOKENS, backgroundTokens } from '../lib/backgroundTokens'
import { LOOK_TOKENS, lookTokens } from '../lib/lookTokens'
import { accentTokens, choiceColour, fitAccent, lightBackgrounds, parseRgb, toHex, type AccentChoice, type Rgb } from '../lib/accentColour'
import { BASE_LOOK, builtInLook, isThemeId, parseOwnDesign, sameLook, type DesignLook, type OwnDesign, type ThemeId } from '../lib/ownDesigns'

export type { ThemeId } from '../lib/ownDesigns'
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

/** What this device shows: a built-in design, or one of the band's own designs (`own:<id>`). */
export type DesignSelection = ThemeId | `own:${string}`

export const ownSelection = (id: string): DesignSelection => `own:${id}`

const THEME_KEY = 'stageboard-theme-id'
/** A copy of the chosen own design (#1077): the device draws it at once on a cold start, before the band's data is read. */
const OWN_KEY = 'stageboard-own-design'
/** Unchanged from before themes existed, so an upgrade keeps a user's light/dark choice. */
const LIGHT_DARK_KEY = 'stageboard-theme'

function readStoredSelection(): { selection: DesignSelection; own: OwnDesign | null } {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    if (stored?.startsWith('own:')) {
      const own = parseOwnDesign(JSON.parse(localStorage.getItem(OWN_KEY) ?? 'null'))
      if (own && ownSelection(own.id) === stored) return { selection: stored as DesignSelection, own }
    }
    return { selection: isThemeId(stored) ? stored : 'default', own: null }
  } catch {
    return { selection: 'default', own: null }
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

/**
 * Draws a design: its base theme, then its backgrounds, accent, corners, shadows, contrast and font over it. The device's light/dark
 * choice is for the built-in Klassisch only (the other four were designed for the stage and always render dark); an own design says
 * its brightness itself, so it looks the same on every device.
 */
function applyDesign(look: DesignLook, lightDark: LightDark, own: boolean): void {
  const root = document.documentElement
  root.setAttribute('data-theme', look.base)
  root.classList.toggle('light', !own && look.base === 'default' && lightDark === 'light')
  // Taken away together first: backgrounds and contrast both set the text colours and lines.
  for (const name of [...BACKGROUND_TOKENS, ...LOOK_TOKENS]) root.style.removeProperty(name)
  const ownBackgrounds = look.background !== null || look.tint !== null
  if (ownBackgrounds) {
    const base = BASE_LOOK[look.base]
    for (const [name, value] of Object.entries(backgroundTokens(look.background ?? base.background, look.tint ?? base.tint))) root.style.setProperty(name, value)
  }
  // On backgrounds of its own even the base's accent is fitted to them (amber on white would not stand out).
  applyAccent(look.accent ?? (ownBackgrounds ? toHex(BASE_LOOK[look.base].accent) : null))
  for (const [name, value] of Object.entries(lookTokens(look, lightBackgrounds(themeBackgrounds())))) root.style.setProperty(name, value)
}

function store(selection: DesignSelection, own: OwnDesign | null, lightDark: LightDark): void {
  try {
    durableSetItem(THEME_KEY, selection)
    durableSetItem(LIGHT_DARK_KEY, lightDark)
    if (own) durableSetItem(OWN_KEY, JSON.stringify(own))
    else durableRemoveItem(OWN_KEY)
  } catch {
    // Private mode / blocked storage: the choice still works for this session.
  }
}

interface ThemeState {
  selection: DesignSelection
  /** The chosen own design as last read from the band (null: a built-in design is chosen). */
  own: OwnDesign | null
  lightDark: LightDark
  /** A design being edited, drawn instead of the chosen one until the editor closes (null: none). */
  previewing: DesignLook | null
  /** Choose a built-in design. */
  selectBuiltIn: (themeId: ThemeId) => void
  /** Choose one of the band's own designs. */
  selectOwn: (design: OwnDesign) => void
  /** The band's own designs were read: follow a change to the chosen one; where it was deleted, its base design takes over. */
  ownDesignsChanged: (designs: OwnDesign[]) => void
  /** Draw a design while it is edited (the whole app shows it); null: back to the chosen one. */
  preview: (look: DesignLook | null) => void
  toggleLightDark: () => void
}

/** The base theme the device draws now - an own design's base, or the built-in one chosen. */
export function currentBase(state: Pick<ThemeState, 'selection' | 'own' | 'previewing'>): ThemeId {
  return state.previewing?.base ?? state.own?.base ?? (isThemeId(state.selection) ? state.selection : 'default')
}

function chosenLook(state: Pick<ThemeState, 'selection' | 'own'>): DesignLook {
  return state.own ?? builtInLook(isThemeId(state.selection) ? state.selection : 'default')
}

const initial = readStoredSelection()

export const useThemeStore = create<ThemeState>((set, get) => ({
  selection: initial.selection,
  own: initial.own,
  lightDark: readStoredLightDark(),
  previewing: null,
  selectBuiltIn: (themeId) => {
    set({ selection: themeId, own: null })
    if (!get().previewing) applyDesign(builtInLook(themeId), get().lightDark, false)
    store(themeId, null, get().lightDark)
  },
  selectOwn: (design) => {
    const selection = ownSelection(design.id)
    set({ selection, own: design })
    if (!get().previewing) applyDesign(design, get().lightDark, true)
    store(selection, design, get().lightDark)
  },
  ownDesignsChanged: (designs) => {
    const { own } = get()
    if (!own) return
    const now = designs.find((d) => d.id === own.id)
    if (!now) {
      get().selectBuiltIn(own.base)
      return
    }
    if (now.name !== own.name || !sameLook(now, own)) get().selectOwn(now)
  },
  preview: (look) => {
    set({ previewing: look })
    applyDesign(look ?? chosenLook(get()), get().lightDark, look !== null || get().own !== null)
  },
  toggleLightDark: () => {
    const next: LightDark = get().lightDark === 'dark' ? 'light' : 'dark'
    set({ lightDark: next })
    applyDesign(get().previewing ?? chosenLook(get()), next, get().previewing !== null || get().own !== null)
    store(get().selection, get().own, next)
  },
}))

/** Applies the stored design before the first render, so the app never flashes the wrong one. */
export function initTheme(): void {
  const state = useThemeStore.getState()
  applyDesign(chosenLook(state), state.lightDark, state.own !== null)
}
