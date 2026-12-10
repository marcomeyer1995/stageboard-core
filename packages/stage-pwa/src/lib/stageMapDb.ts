import type { StageEquipment, StageGroup, StageSetup } from 'shared-types'
import { createWorkspaceCollection } from './workspaceCollection'

/** The stage map (docs/31 §7): the band's equipment, one document each, and its setups - cables,
 * patch and positions per setup. Two collections so moving a tablet in one setup never conflicts
 * with the admin renaming the mixer. */
const equipment = createWorkspaceCollection<StageEquipment>('stage-equipment')
const setups = createWorkspaceCollection<StageSetup>('stage-setups')

/** Which app on a device with several (release, Dev, Chrome) came to the front last - one document
 * per device box (Marco, 2026-11-07): only that one plays. */
export interface StageFrontApp {
  id: string
  appId: string
  at: number
}
const front = createWorkspaceCollection<StageFrontApp>('stage-front')

/** The band's group boxes (Marco, 2026-12-09) - the same in every setup, members carry the id. */
const groups = createWorkspaceCollection<StageGroup>('stage-groups')

export const stageEquipmentDb = equipment
export const stageGroupsDb = groups
export const stageSetupsDb = setups
export const stageFrontDb = front
