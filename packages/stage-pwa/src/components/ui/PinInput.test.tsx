import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { PinInput } from './PinInput'

function Harness() {
  const [pin, setPin] = useState('')
  return <PinInput value={pin} onChange={setPin} placeholder="PIN" />
}

const MASKED = '[-webkit-text-fill-color:transparent]'

describe('PinInput (#898)', () => {
  it('is masked by default - dots drawn over transparent digits - with the numeric keypad', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    expect(input.inputMode).toBe('numeric')
    fireEvent.change(input, { target: { value: '12' } })
    expect(input.className).toContain(MASKED)
    expect(screen.getByTestId('pin-mask').textContent).toBe('\u2022\u2022')
  })

  it('shows the placeholder while empty - nothing to mask', () => {
    render(<Harness />)
    expect((screen.getByPlaceholderText('PIN') as HTMLInputElement).className).not.toContain(MASKED)
    expect(screen.queryByTestId('pin-mask')).toBeNull()
  })

  it('is no password field and has no text-security mask - iOS would offer to save either in the keychain', () => {
    render(<Harness />)
    const input = screen.getByPlaceholderText('PIN') as HTMLInputElement
    fireEvent.change(input, { target: { value: '1234' } })
    expect(input.type).toBe('text')
    expect(input.className).not.toContain('text-security')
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
    fireEvent.change(input, { target: { value: '1234' } })
    const eye = screen.getByRole('button')
    fireEvent.click(eye)
    expect(input.className).not.toContain(MASKED)
    expect(screen.queryByTestId('pin-mask')).toBeNull()
    expect(eye.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(eye)
    expect(input.className).toContain(MASKED)
  })
})
