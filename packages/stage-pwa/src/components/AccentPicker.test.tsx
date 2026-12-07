import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AccentChoice } from '../lib/accentColour'
import type { ThemeId } from '../lib/ownDesigns'
import { AccentPicker } from './AccentPicker'

const root = document.documentElement
let chosen: AccentChoice | null = null

function designBackground(stage: string, surface: string) {
  root.style.setProperty('--sb-stage', stage)
  root.style.setProperty('--sb-surface', surface)
}

/** The editor's part: it holds the value. */
function Editor({ base = 'default' }: { base?: ThemeId }) {
  const [accent, setAccent] = useState<AccentChoice | null>(null)
  chosen = accent
  return <AccentPicker base={base} value={accent} onChange={setAccent} />
}

beforeEach(() => {
  chosen = null
  designBackground('0 0 0', '23 23 23')
})
afterEach(() => {
  root.style.removeProperty('--sb-stage')
  root.style.removeProperty('--sb-surface')
})

describe('AccentPicker (#1077)', () => {
  it("shows the base's colour as chosen - from the palette, or as one's own where the palette lacks it", () => {
    render(<Editor />)
    expect(screen.getByRole('radio', { name: 'Bernstein' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('radio', { name: 'Farbe des Designs' })).not.toBeInTheDocument()
  })

  it("a base colour outside the palette shows under one's own", () => {
    render(<Editor base="soft-cards" />)
    expect(screen.getByRole('radio', { name: 'Eigene Farbe…' })).toHaveAttribute('aria-checked', 'true')
  })

  it("a colour of the palette is chosen; the base's own again stores nothing", () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('radio', { name: 'Blau' }))
    expect(screen.getByRole('radio', { name: 'Blau' })).toHaveAttribute('aria-checked', 'true')
    expect(chosen).toBe('blue')

    fireEvent.click(screen.getByRole('radio', { name: 'Bernstein' }))
    expect(chosen).toBeNull()
  })

  it('on a light design nothing is greyed out - a light colour shows darker', () => {
    designBackground('255 255 255', '250 250 250')
    render(<Editor />)
    const yellow = screen.getByRole('radio', { name: 'Gelb' })
    expect(yellow).toBeEnabled()
    expect(yellow.style.backgroundColor).not.toBe('rgb(250, 204, 21)')
    fireEvent.click(yellow)
    expect(chosen).toBe('yellow')
  })

  it("one's own colour from the wheel is kept as #rrggbb", () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('radio', { name: 'Eigene Farbe…' }))
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Farbrad' }), { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }))

    expect(chosen).toMatch(/^#[0-9a-f]{6}$/)
    expect(screen.getByRole('radio', { name: 'Eigene Farbe…' })).toHaveAttribute('aria-checked', 'true')
  })
})
