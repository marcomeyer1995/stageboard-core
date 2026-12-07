import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OwnDesign } from '../lib/ownDesigns'

const db = vi.hoisted(() => ({ docs: [] as OwnDesign[] }))
vi.mock('../lib/ownDesignsDb', () => ({
  switchOwnDesignsWorkspace: vi.fn(),
  getAllOwnDesigns: vi.fn(async () => db.docs),
  putOwnDesign: vi.fn(async (doc: OwnDesign) => {
    db.docs = [...db.docs.filter((d) => d.id !== doc.id), doc]
  }),
  removeOwnDesign: vi.fn(async (id: string) => {
    db.docs = db.docs.filter((d) => d.id !== id)
  }),
  ownDesignsChanges: vi.fn(() => ({ on: vi.fn(), cancel: vi.fn() })),
}))

const { useThemeStore } = await import('../store/useThemeStore')
const { useOwnDesignsStore } = await import('../store/useOwnDesignsStore')
const { useDialogStore } = await import('../store/useDialogStore')
const { ThemeSwitcher } = await import('./ThemeSwitcher')

const root = document.documentElement
const openAir: OwnDesign = { id: 'd1', name: 'Open Air', base: 'soft-cards', background: null, tint: null, accent: 'blue', corners: 'square', shadows: null, contrast: 'high', font: null }

beforeEach(() => {
  localStorage.clear()
  db.docs = []
  useOwnDesignsStore.setState({ designs: [], loaded: true })
  useThemeStore.getState().preview(null)
  useThemeStore.getState().selectBuiltIn('default')
})

const dropdown = () => screen.getByRole('combobox', { name: 'Design' }) as HTMLSelectElement

describe('design dropdown and editor (#1077)', () => {
  it('lists the built-in designs and the band\'s own in one dropdown; choosing an own one draws it', () => {
    useOwnDesignsStore.setState({ designs: [openAir] })
    render(<ThemeSwitcher />)
    const labels = [...dropdown().querySelectorAll('optgroup')].map((g) => g.label)
    expect(labels).toEqual(['Fertige Designs', 'Eigene Designs der Band'])

    fireEvent.change(dropdown(), { target: { value: 'own:d1' } })
    expect(root.getAttribute('data-theme')).toBe('soft-cards')
    expect(root.style.getPropertyValue('--sb-radius')).toBe('0px')
    expect(localStorage.getItem('stageboard-theme-id')).toBe('own:d1')
    expect(screen.getByRole('button', { name: 'Bearbeiten…' })).toBeInTheDocument()
  })

  it('a new design starts as a copy of the design shown - no base to pick', () => {
    useOwnDesignsStore.setState({ designs: [openAir] })
    useThemeStore.getState().selectOwn(openAir)
    render(<ThemeSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Neues Design…' }))
    expect(screen.queryByLabelText('Grundlage')).not.toBeInTheDocument()
    const checked = (group: string) => screen.getByRole('radiogroup', { name: group }).querySelector('[aria-checked="true"]')
    expect(checked('Hintergrund')).toHaveTextContent('Dunkel')
    expect(checked('Tönung')).toHaveTextContent('Kalt')
    expect(screen.getByRole('radio', { name: 'Blau' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Eckig' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Hoch' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Name')).toHaveValue('')
  })

  it('a new design is made in the editor: the app shows it while editing, "Speichern" stores it in the band and chooses it', async () => {
    useThemeStore.getState().selectBuiltIn('neon-live')
    render(<ThemeSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Neues Design…' }))
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Open Air ' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Eckig' }))
    expect(root.getAttribute('data-theme')).toBe('neon-live')
    expect(root.style.getPropertyValue('--sb-radius')).toBe('0px')

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Speichern' })))
    expect(db.docs).toEqual([expect.objectContaining({ name: 'Open Air', base: 'neon-live', corners: 'square', font: null })])
    expect(useThemeStore.getState().selection).toBe(`own:${db.docs[0]!.id}`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(root.style.getPropertyValue('--sb-radius')).toBe('0px')
    expect(dropdown().value).toBe(`own:${db.docs[0]!.id}`)
  })

  it('"Abbrechen" goes back to what was shown and stores nothing', () => {
    render(<ThemeSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Neues Design…' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Eckig' }))
    expect(root.style.getPropertyValue('--sb-radius')).toBe('0px')
    expect(screen.queryByRole('radio', { name: 'Design' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(root.style.getPropertyValue('--sb-radius')).toBe('')
    expect(db.docs).toEqual([])
  })

  it('deleting the shown design asks first, removes it from the band and goes back to its base', async () => {
    db.docs = [openAir]
    useOwnDesignsStore.setState({ designs: [openAir] })
    useThemeStore.getState().selectOwn(openAir)
    const confirm = vi.fn().mockResolvedValue(true)
    useDialogStore.setState({ confirm })
    render(<ThemeSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Bearbeiten…' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Design löschen' })))

    expect(confirm).toHaveBeenCalled()
    expect(db.docs).toEqual([])
    await waitFor(() => expect(useThemeStore.getState().selection).toBe('soft-cards'))
    expect(root.style.getPropertyValue('--sb-radius')).toBe('')
  })
})

describe('backgrounds of an own design (#1077)', () => {
  it('brightness and tint are drawn and say the brightness themselves - the device\'s light/dark is for Klassisch only', () => {
    useThemeStore.getState().selectBuiltIn('default')
    if (useThemeStore.getState().lightDark === 'dark') useThemeStore.getState().toggleLightDark()
    expect(root.classList.contains('light')).toBe(true)

    useThemeStore.getState().selectOwn({ ...openAir, base: 'default', background: 'black', tint: 'warm' })
    expect(root.classList.contains('light')).toBe(false)
    expect(root.style.getPropertyValue('--sb-stage')).toBe('0 0 0')
    expect(root.style.getPropertyValue('color-scheme')).toBe('dark')

    // Every text colour comes with the backgrounds - also beside corners and contrast, which touch the same tokens.
    useThemeStore.getState().selectOwn({ ...openAir, base: 'default', background: 'light', tint: null, contrast: null })
    for (const name of ['--sb-ink', '--sb-ink-soft', '--sb-ink-muted', '--sb-ink-faint', '--sb-line']) expect(root.style.getPropertyValue(name), name).not.toBe('')
    expect(root.style.getPropertyValue('--sb-ink-soft')).not.toBe('212 212 216')
    // The base's amber, fitted to the light backgrounds.
    expect(root.style.getPropertyValue('--sb-accent')).not.toBe('')
    expect(root.style.getPropertyValue('--sb-accent')).not.toBe('245 158 11')
    render(<ThemeSwitcher />)
    expect(screen.queryByRole('radiogroup', { name: 'Hell oder dunkel' })).not.toBeInTheDocument()

    useThemeStore.getState().selectBuiltIn('default')
    expect(root.style.getPropertyValue('--sb-stage')).toBe('')
    useThemeStore.getState().toggleLightDark()
  })

  it('a copy of Klassisch in light mode is light itself', () => {
    useThemeStore.getState().selectBuiltIn('default')
    useThemeStore.getState().toggleLightDark()
    render(<ThemeSwitcher />)
    fireEvent.click(screen.getByRole('button', { name: 'Neues Design…' }))
    expect(screen.getByRole('radiogroup', { name: 'Hintergrund' }).querySelector('[aria-checked="true"]')).toHaveTextContent('Hell')
    expect(root.style.getPropertyValue('color-scheme')).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    useThemeStore.getState().toggleLightDark()
  })
})

describe('the chosen own design follows the band (#1077)', () => {
  it('a change made on another device is drawn; a deleted design gives way to its base', () => {
    useThemeStore.getState().selectOwn(openAir)
    useThemeStore.getState().ownDesignsChanged([{ ...openAir, corners: 'round' }])
    expect(root.style.getPropertyValue('--sb-radius')).toBe('1.25rem')
    expect(JSON.parse(localStorage.getItem('stageboard-own-design')!).corners).toBe('round')

    useThemeStore.getState().ownDesignsChanged([])
    expect(useThemeStore.getState().selection).toBe('soft-cards')
    expect(localStorage.getItem('stageboard-own-design')).toBeNull()
  })
})
