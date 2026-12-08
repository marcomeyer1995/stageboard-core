import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_TEXT_SCALE, MIN_TEXT_SCALE, useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { TextSizeSettings } from './TextSizeSettings'

describe('TextSizeSettings', () => {
  afterEach(() => act(() => useContentFontSizeStore.getState().setTextScale(100)))

  it('− and + change the size in 10 % steps, within 100-250 % (Marco, 2026-10-16: no slider that a scrolling finger moves)', () => {
    act(() => useContentFontSizeStore.getState().setTextScale(120))
    render(<TextSizeSettings />)
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Größer' }))
    expect(useContentFontSizeStore.getState().textScale).toBe(130)
    fireEvent.click(screen.getByRole('button', { name: 'Kleiner' }))
    fireEvent.click(screen.getByRole('button', { name: 'Kleiner' }))
    expect(useContentFontSizeStore.getState().textScale).toBe(110)
    act(() => useContentFontSizeStore.getState().setTextScale(MAX_TEXT_SCALE))
    expect(screen.getByRole('button', { name: 'Größer' })).toBeDisabled()
    act(() => useContentFontSizeStore.getState().setTextScale(MIN_TEXT_SCALE))
    expect(screen.getByRole('button', { name: 'Kleiner' })).toBeDisabled()
  })

  it('one size for the app pages and the widgets (Marco, 2026-12-08): the root font size and the widget base follow it', () => {
    act(() => useContentFontSizeStore.getState().setTextScale(150))
    expect(document.documentElement.style.fontSize).toBe('150%')
    expect(useContentFontSizeStore.getState().baseFontSize).toBe(27)
    act(() => useContentFontSizeStore.getState().setTextScale(100))
    expect(document.documentElement.style.fontSize).toBe('')
    expect(useContentFontSizeStore.getState().baseFontSize).toBe(18)
  })

  it('never below 100 %: the stage floors are the 100 % sizes', () => {
    act(() => useContentFontSizeStore.getState().setTextScale(60))
    expect(useContentFontSizeStore.getState().textScale).toBe(100)
  })
})
