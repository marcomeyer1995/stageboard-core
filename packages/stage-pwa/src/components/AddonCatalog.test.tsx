import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import '../i18n'

const lib = vi.hoisted(() => ({
  lists: [] as Array<{ id: string; repository: string; addedAt: number }>,
  fetched: [] as string[][],
}))
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))
vi.mock('../lib/workspaceCollection', () => ({ createWorkspaceCollection: () => ({ switchWorkspace: vi.fn() }) }))
vi.mock('../lib/addonRepository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/addonRepository')>()
  const manifest = (id: string, name: string, helpers?: object) => ({ id, name, version: '1.0.0', runtime: 'device', capabilities: [], transports: [], hardwareIds: [], apiVersion: 1, permissions: [], files: [], ...(helpers ? { helpers } : {}) })
  return {
    ...actual,
    bandAddonLists: async () => [...lib.lists],
    addAddonList: async (_band: string, address: string) => {
      const source = { id: 'band--list', repository: `https://${address}`, addedAt: 1 }
      lib.lists.push(source)
      return source
    },
    removeAddonList: vi.fn(),
    fetchAddonCatalog: async (_band: string, from: string[]) => {
      lib.fetched.push(from)
      return {
        lists: from.map((repository, i) => ({ repository, name: `Liste ${i + 1}`, readAt: 0 })),
        addons: [
          { repository: 'https://github.com/dev/mg30', publisher: 'dev', lists: [from[0]!], manifest: manifest('nux-mg30', 'NUX MG-30') },
          ...(from.length > 1 ? [{ repository: 'https://github.com/dev/yt', publisher: 'dev', lists: [from[1]!], manifest: manifest('yt', 'YouTube', { android: { package: 'de.x', certSha256: ['a'.repeat(64)] } }) }] : []),
        ],
      }
    },
  }
})

const { AddonCatalog } = await import('./AddonCatalog')

describe('the add-on catalogue (#1035)', () => {
  it('a second list adds its add-ons; one is opened for install without typing its address; search and filter narrow it', async () => {
    const onPick = vi.fn()
    const { rerender } = render(<AddonCatalog workspaceId="band" installed={[]} query="" onPick={onPick} />)
    expect(await screen.findByText('NUX MG-30')).toBeInTheDocument()
    expect(screen.queryByText('YouTube')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('GitHub-Adresse einer Add-on-Liste'), { target: { value: 'github.com/band/list' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }))
    expect(await screen.findByText('YouTube')).toBeInTheDocument()
    expect(lib.fetched[lib.fetched.length - 1]).toEqual(['https://github.com/marcomeyer1995/stageboard-addons', 'https://github.com/band/list'])

    fireEvent.click(screen.getAllByRole('button', { name: 'Ansehen' })[1]!)
    expect(onPick).toHaveBeenCalledWith('https://github.com/dev/yt')

    fireEvent.click(screen.getByRole('radio', { name: 'Mit Hilfsprogramm' }))
    await waitFor(() => expect(screen.queryByText('NUX MG-30')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('radio', { name: 'Alle' }))
    rerender(<AddonCatalog workspaceId="band" installed={[]} query="nux" onPick={onPick} />)
    expect(screen.getByText('NUX MG-30')).toBeInTheDocument()
    expect(screen.queryByText('YouTube')).not.toBeInTheDocument()
  })
})
