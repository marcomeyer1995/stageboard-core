import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useThemeStore } from '../store/useThemeStore'
import { LookSettings } from './LookSettings'

const root = document.documentElement

beforeEach(() => {
  localStorage.clear()
  useThemeStore.getState().setLook({ corners: null, shadows: null, contrast: null, font: null })
})

describe('LookSettings (#1077 step 2)', () => {
  it("starts on the design's own for all three", () => {
    render(<LookSettings />)
    for (const group of ['Ecken', 'Schatten', 'Kontrast', 'Schrift']) {
      expect(screen.getByRole('radiogroup', { name: group }).querySelector('[aria-checked="true"]')).toHaveTextContent('Design')
    }
    expect(root.style.getPropertyValue('--sb-radius')).toBe('')
  })

  it('round corners, no shadows and high contrast apply over the design and are kept', () => {
    render(<LookSettings />)
    fireEvent.click(screen.getByRole('radio', { name: 'Rund' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Aus' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Hoch' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Manrope' }))

    expect(root.style.getPropertyValue('--sb-radius')).toBe('1.25rem')
    expect(root.style.getPropertyValue('--sb-shadow')).toBe('none')
    expect(root.style.getPropertyValue('--sb-ink-faint')).not.toBe('')
    expect(JSON.parse(localStorage.getItem('stageboard-look')!)).toEqual({ corners: 'round', shadows: 'off', contrast: 'high', font: 'manrope' })
    expect(root.style.getPropertyValue('--sb-font-body')).toContain('Manrope')
  })

  it('each font shows in itself', () => {
    render(<LookSettings />)
    expect(screen.getByRole('radio', { name: 'Archivo' }).style.fontFamily).toContain('Archivo')
  })

  it("back to the design's own takes them away", () => {
    render(<LookSettings />)
    fireEvent.click(screen.getByRole('radio', { name: 'Eckig' }))
    const corners = screen.getByRole('radiogroup', { name: 'Ecken' })
    fireEvent.click(corners.querySelector('[role="radio"]')!)

    expect(root.style.getPropertyValue('--sb-radius')).toBe('')
    expect(localStorage.getItem('stageboard-look')).toBeNull()
  })
})
