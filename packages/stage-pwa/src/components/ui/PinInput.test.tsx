import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PinInput } from './PinInput'

function Harness() {
  const [pin, setPin] = useState('')
  return <PinInput value={pin} onChange={setPin} placeholder="PIN" />
}

/** jsdom has no CSS.supports - say what a browser would. */
function cssMask(supported: boolean): void {
  vi.stubGlobal('CSS', { supports: (property: string) => supported && property === '-webkit-text-security' })
}

describe('PinInput (#898)', () => {
  beforeEach(() => cssMask(true))
  afterEach(() => vi.unstubAllGlobals())

  it('is masked by default, with the numeric keypad', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    expect(input.className).toContain('[-webkit-text-security:disc]')
    expect(input.inputMode).toBe('numeric')
  })

  it('is no password field - iOS would offer to save it in the keychain', () => {
    render(<Harness />)
    expect((screen.getByPlaceholderText('PIN') as HTMLInputElement).type).toBe('text')
  })

  it('keeps digits only, at most four', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    fireEvent.change(input, { target: { value: '12a3-456' } })
    expect(input.value).toBe('1234')
  })

  it('the eye button shows and hides the PIN', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    const eye = screen.getByRole('button')
    fireEvent.click(eye)
    expect(input.className).not.toContain('text-security')
    expect(eye.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(eye)
    expect(input.className).toContain('[-webkit-text-security:disc]')
  })

  it('falls back to a password field where the browser cannot mask with CSS - never a PIN in plain sight', () => {
    cssMask(false)
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    expect(input.type).toBe('password')
    expect(input.className).not.toContain('text-security')
    fireEvent.click(screen.getByRole('button'))
    expect(input.type).toBe('text')
  })
})
