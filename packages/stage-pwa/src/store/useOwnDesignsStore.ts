import { create } from 'zustand'
import { coalesced } from '../lib/coalesced'
import type { LocalChangesHandle } from '../lib/localChanges'
import { parseOwnDesign, type OwnDesign } from '../lib/ownDesigns'
import { getAllOwnDesigns, ownDesignsChanges, putOwnDesign, removeOwnDesign, switchOwnDesignsWorkspace } from '../lib/ownDesignsDb'
import { useThemeStore } from './useThemeStore'

interface OwnDesignsState {
  /** The band's own designs, by name. */
  designs: OwnDesign[]
  /** Read from the band's database at least once - before that, an own design missing from `designs` is not yet known, not gone. */
  loaded: boolean
  init: (workspaceId: string) => Promise<void>
  save: (design: OwnDesign) => Promise<void>
  remove: (id: string) => Promise<void>
}

let changesHandle: LocalChangesHandle<OwnDesign> | null = null

async function refresh(set: (partial: Partial<OwnDesignsState>) => void) {
  const designs = (await getAllOwnDesigns())
    .map(parseOwnDesign)
    .filter((d): d is OwnDesign => d !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
  set({ designs, loaded: true })
  useThemeStore.getState().ownDesignsChanged(designs)
}

/** The band's own designs (#1077, docs/15 §8): created in the design editor, chosen per device in the design dropdown. */
export const useOwnDesignsStore = create<OwnDesignsState>((set) => ({
  designs: [],
  loaded: false,
  init: async (workspaceId) => {
    changesHandle?.cancel()
    changesHandle = null
    switchOwnDesignsWorkspace(workspaceId)
    set({ designs: [], loaded: false })
    await refresh(set)
    changesHandle = ownDesignsChanges()
    changesHandle.on('change', coalesced(() => refresh(set)))
  },
  save: async (design) => {
    await putOwnDesign(design)
  },
  remove: async (id) => {
    await removeOwnDesign(id)
  },
}))
