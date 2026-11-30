import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const { useBandSettingsStore } = await import('../store/useBandSettingsStore')
const { AnnouncementTextsDialog } = await import('./AnnouncementTextsDialog')

describe('AnnouncementTextsDialog (Marco, 2026-10-16)', () => {
  it('holds this device\'s on/off switch on top, above the band-wide settings', () => {
    useBandSettingsStore.setState({ settings: { id: 'band', announcements: { enabled: true } as never } } as never)
    render(<AnnouncementTextsDialog onClose={() => {}} />)
    const here = screen.getByText('Auf diesem Gerät').closest('section')!
    expect(within(here).getByText('Ansagen der Songteile')).toBeInTheDocument()
  })
})
