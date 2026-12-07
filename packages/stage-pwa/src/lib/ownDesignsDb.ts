import type { OwnDesign } from './ownDesigns'
import { createWorkspaceCollection } from './workspaceCollection'

/** The band's own designs (#1077), one document each - replicate like dashboards; any member may add or change one. */
const designs = createWorkspaceCollection<OwnDesign>('designs')

export const switchOwnDesignsWorkspace = designs.switchWorkspace
export const getAllOwnDesigns = designs.getAll
export const putOwnDesign = designs.put
export const removeOwnDesign = designs.remove
export const ownDesignsChanges = designs.changes
