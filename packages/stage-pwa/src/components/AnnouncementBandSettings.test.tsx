import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({ default: class {} }))

const { useBandSettingsStore } = await import('../store/useBandSettingsStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { AnnouncementBandSettings } = await import('./AnnouncementBandSettings')

const save = vi.fn(async () => {})
function setAdmin(isAdmin: boolean) {
  useWorkspaceStore.setState({ workspaces: [{ id: 'w', name: 'Band', isAdmin }] as never, activeWorkspaceId: 'w' })
}

beforeEach(() => {
  save.mockClear()
  useBandSettingsStore.setState({ settings: { id: 'band' }, save })
})

describe('AnnouncementBandSettings (2026-11-30: a band setting, not a plug-in)', () => {
  it('is off for a new band; an admin switches it on in the band settings, then the texts open', () => {
    setAdmin(true)
    render(<AnnouncementBandSettings />)
    const toggle = screen.getByRole('switch', { name: /Die Band sagt ihre Songteile an/ })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByRole('button', { name: /Texte und Muster/ })).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(save).toHaveBeenCalledWith({ id: 'band', announcements: expect.objectContaining({ enabled: true, texts: {} }) })
    act(() => useBandSettingsStore.setState({ settings: { id: 'band', announcements: { enabled: true } as never } }))
    expect(screen.getByRole('button', { name: /Texte und Muster/ })).toBeInTheDocument()
  })

  it('a member sees it but cannot change it', () => {
    setAdmin(false)
    render(<AnnouncementBandSettings />)
    expect(screen.getByText('Nur ein Admin der Band ändert das.')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /Die Band sagt ihre Songteile an/ })).toBeDisabled()
  })
})
