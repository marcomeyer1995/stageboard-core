import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AddonAddressForm } from './AddonAddressForm'

describe('AddonAddressForm', () => {
  it('shows the label, the error under the field and submits only a filled address', () => {
    const onSubmit = vi.fn()
    const { rerender } = render(<AddonAddressForm label="Address" placeholder="x" value="" onChange={() => {}} action="Check" actionDisabled onSubmit={onSubmit} error="Bad" />)
    expect(screen.getByLabelText('Address')).toBeTruthy()
    expect(screen.getByText('Bad')).toBeTruthy()
    fireEvent.submit(screen.getByLabelText('Address').closest('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
    rerender(<AddonAddressForm label="Address" placeholder="x" value="github.com/a/b" onChange={() => {}} action="Check" actionDisabled={false} onSubmit={onSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: 'Check' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})
