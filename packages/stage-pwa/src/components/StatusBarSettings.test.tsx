import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_STATUS_BAR_ORDER } from '../lib/statusBarItems'
import { clampStatusBarSize, useStatusBarPrefsStore } from '../store/useStatusBarPrefsStore'
import { StatusBarSettings } from './StatusBarSettings'

describe('StatusBarSettings', () => {
  beforeEach(() => useStatusBarPrefsStore.getState().reset())

  it('moves an item up the ranking, hides one, and resets to the default', () => {
    render(<StatusBarSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Uhrzeit wichtiger' }))
    expect(useStatusBarPrefsStore.getState().order.slice(0, 3)).toEqual(['duration', 'clock', 'master'])
    fireEvent.click(screen.getByRole('switch', { name: 'Gig / Solo' }))
    expect(useStatusBarPrefsStore.getState().hidden).toEqual(['mode'])
    fireEvent.click(screen.getByRole('button', { name: 'Standard wiederherstellen' }))
    expect(useStatusBarPrefsStore.getState().order).toEqual([...DEFAULT_STATUS_BAR_ORDER])
    expect(useStatusBarPrefsStore.getState().hidden).toEqual([])
  })

  it('the size slider sets the bar size on this device, 100-200 % (2026-12-09)', () => {
    render(<StatusBarSettings />)
    const slider = screen.getByRole('slider', { name: /Größe/ })
    fireEvent.change(slider, { target: { value: '150' } })
    expect(useStatusBarPrefsStore.getState().sizePercent).toBe(150)
    fireEvent.click(screen.getByRole('button', { name: 'Standard wiederherstellen' }))
    expect(useStatusBarPrefsStore.getState().sizePercent).toBe(100)
  })

  it('keeps the size in range and on its steps - never below the stage floor', () => {
    expect(clampStatusBarSize(50)).toBe(100)
    expect(clampStatusBarSize(999)).toBe(200)
    expect(clampStatusBarSize(132)).toBe(130)
    expect(clampStatusBarSize(Number.NaN)).toBe(100)
  })
})
