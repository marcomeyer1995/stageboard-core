import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useThemeStore } from '../store/useThemeStore'
import { AccentPicker } from './AccentPicker'

const root = document.documentElement

function designBackground(stage: string, surface: string) {
  root.style.setProperty('--sb-stage', stage)
  root.style.setProperty('--sb-surface', surface)
}

beforeEach(() => {
  localStorage.clear()
  designBackground('0 0 0', '23 23 23')
  useThemeStore.getState().setAccent(null)
})
afterEach(() => {
  root.style.removeProperty('--sb-stage')
  root.style.removeProperty('--sb-surface')
})

describe('AccentPicker (#1077)', () => {
  it("starts on the design's colour", () => {
    render(<AccentPicker />)
    expect(screen.getByRole('radio', { name: 'Farbe des Designs' })).toHaveAttribute('aria-checked', 'true')
    expect(root.style.getPropertyValue('--sb-accent')).toBe('')
  })

  it('a colour sets the accent tokens over the design and is kept on this device', () => {
    render(<AccentPicker />)
    fireEvent.click(screen.getByRole('radio', { name: 'Blau' }))

    expect(screen.getByRole('radio', { name: 'Blau' })).toHaveAttribute('aria-checked', 'true')
    expect(root.style.getPropertyValue('--sb-accent')).toBe('59 130 246')
    expect(root.style.getPropertyValue('--sb-accent-ink')).toBe('0 0 0')
    expect(localStorage.getItem('stageboard-accent')).toBe('blue')
  })

  it("back to the design's colour removes them", () => {
    render(<AccentPicker />)
    fireEvent.click(screen.getByRole('radio', { name: 'Pink' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Farbe des Designs' }))

    expect(root.style.getPropertyValue('--sb-accent')).toBe('')
    expect(localStorage.getItem('stageboard-accent')).toBeNull()
  })

  it('on a light design nothing is greyed out - a light colour shows and applies darker', () => {
    designBackground('255 255 255', '250 250 250')
    render(<AccentPicker />)
    const yellow = screen.getByRole('radio', { name: 'Gelb' })
    expect(yellow).toBeEnabled()
    expect(yellow.style.backgroundColor).not.toBe('rgb(250, 204, 21)')

    fireEvent.click(yellow)
    expect(root.style.getPropertyValue('--sb-accent')).not.toBe('250 204 21')
    expect(localStorage.getItem('stageboard-accent')).toBe('yellow')
  })

  it('one\'s own colour from the wheel is kept as #rrggbb', () => {
    render(<AccentPicker />)
    fireEvent.click(screen.getByRole('radio', { name: 'Eigene Farbe…' }))
    const wheel = screen.getByRole('slider', { name: 'Farbrad' })
    fireEvent.keyDown(wheel, { key: 'ArrowRight' })
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }))

    expect(localStorage.getItem('stageboard-accent')).toMatch(/^#[0-9a-f]{6}$/)
    expect(screen.getByRole('radio', { name: 'Eigene Farbe…' })).toHaveAttribute('aria-checked', 'true')
  })
})
