import { practiceStartAt } from './practiceQueue'
import { startShowAt } from './queue'
import { useAppModeStore } from '../store/useAppModeStore'
import { useShowStateStore } from '../store/useShowStateStore'

/**
 * "Üben" and "Auftritt" in the Bibliothek (#1102): put this device where the page points, then the
 * caller shows the Boards. Both return false when nothing changed (the caller stays put).
 */

/** Solo Üben with `setlistId` (`null` = the whole catalog in `catalogOrder`), standing on
 * `entryId` (`null` = the first). Refused while the live show plays (useAppModeStore). */
export function practiceFrom(setlistId: string | null, entryId: string | null, catalogOrder: string[] | null = null): boolean {
  if (!useAppModeStore.getState().setMode('practice')) return false
  practiceStartAt(setlistId, entryId, catalogOrder)
  return true
}

/** The band plays `setlistId` from `entryId` (`null` = from the start), and this device is in Gig
 * mode. Only the master starts a show, and never over a playing one. */
export async function showFrom(setlistId: string, entryId: string | null): Promise<boolean> {
  const { isMaster, state } = useShowStateStore.getState()
  if (!isMaster || state.playbackStatus === 'playing') return false
  if (!useAppModeStore.getState().setMode('gig')) return false
  return startShowAt(setlistId, entryId)
}
