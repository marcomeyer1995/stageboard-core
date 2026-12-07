import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { NO_LOOK, type LookChoices } from '../lib/lookTokens'
import { LookSettings } from './LookSettings'

let chosen: LookChoices = NO_LOOK

function Editor() {
  const [look, setLook] = useState<LookChoices>(NO_LOOK)
  chosen = look
  return <LookSettings base="soft-cards" value={look} onChange={(change) => setLook({ ...look, ...change })} />
}

describe('LookSettings (#1077)', () => {
  it("shows the base's own values as chosen - no \"Design\" option", () => {
    render(<Editor />)
    const checked = (group: string) => screen.getByRole('radiogroup', { name: group }).querySelector('[aria-checked="true"]')
    expect(checked('Ecken')).toHaveTextContent('Rund')
    expect(checked('Schatten')).toHaveTextContent('An')
    expect(checked('Kontrast')).toHaveTextContent('Normal')
    expect(checked('Schrift')).toHaveTextContent('Manrope')
    expect(screen.queryByRole('radio', { name: 'Design' })).not.toBeInTheDocument()
  })

  it("changes are kept; the base's own value again stores nothing", () => {
    render(<Editor />)
    fireEvent.click(screen.getByRole('radio', { name: 'Eckig' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Aus' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Hoch' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Plex' }))
    expect(chosen).toEqual({ corners: 'square', shadows: 'off', contrast: 'high', font: 'plex' })

    fireEvent.click(screen.getByRole('radio', { name: 'Rund' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Normal' }))
    expect(chosen.corners).toBeNull()
    expect(chosen.contrast).toBeNull()
  })

  it('each font shows in itself', () => {
    render(<Editor />)
    expect(screen.getByRole('radio', { name: 'Archivo' }).style.fontFamily).toContain('Archivo')
  })
})
