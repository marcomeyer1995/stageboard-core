/**
 * Host command to delete a band (#70 break-glass, first piece). Deleting through the
 * app needs that band's admin login - useless for leftovers nobody can log into any more (test
 * bands from development). Run by the host itself on behalf of `npm run band:delete`
 * (admin/index.ts).
 *
 *   npm run band:delete -w node-host                                 # list bands
 *   npm run band:delete -w node-host -- <band-id> --confirm "<name>" # delete one
 *
 * Guards: the exact band name has to be typed (like "Band für alle löschen" in the app), and the
 * band whose hardware the host currently serves can't be deleted. the database keeps deleted
 * databases recoverable (docs/03 §0b).
 */
import type { AdminContext } from './index.js'
import { deprovisionWorkspace, listWorkspaces } from '../workspaceProvisioning.js'

export interface Band {
  workspaceId: string
  workspaceName: string
}

export type Plan =
  | { kind: 'list' }
  | { kind: 'delete'; band: Band }
  | { kind: 'error'; message: string }

/** Pure decision: what the given arguments ask for, and whether it is allowed. */
export function planDeletion(args: string[], bands: Band[], activeWorkspaceId: string | null): Plan {
  const positional = args.filter((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--confirm')
  if (positional.length === 0) return { kind: 'list' }
  const id = positional[0]
  const band = bands.find((b) => b.workspaceId === id)
  if (!band) return { kind: 'error', message: `Keine Band mit der ID ${id} auf diesem Host.` }
  if (band.workspaceId === activeWorkspaceId) {
    return {
      kind: 'error',
      message: `"${band.workspaceName}" ist die aktive Band dieses Hosts und wird nicht gelöscht. Erst in der App eine andere Band aktivieren.`,
    }
  }
  const confirmIndex = args.indexOf('--confirm')
  const typed = confirmIndex >= 0 ? args[confirmIndex + 1] : undefined
  if (typed !== band.workspaceName) {
    return {
      kind: 'error',
      message: `Zur Bestätigung den genauen Namen angeben: --confirm "${band.workspaceName}"`,
    }
  }
  return { kind: 'delete', band }
}

export async function deleteBand(args: string[], { database, print, activeWorkspaceId }: AdminContext): Promise<number> {
  const bands = await listWorkspaces(database)
  const active = activeWorkspaceId()
  const plan = planDeletion(args, bands, active)

  if (plan.kind === 'list') {
    print('Bands auf diesem Host:')
    for (const band of bands) {
      print(`  ${band.workspaceId}  ${band.workspaceName}${band.workspaceId === active ? '  (aktiv)' : ''}`)
    }
    print('\nLöschen: npm run band:delete -w node-host -- <ID> --confirm "<Name>"')
    return 0
  }
  if (plan.kind === 'error') {
    print(plan.message)
    return 1
  }
  const copy = await deprovisionWorkspace(database, plan.band.workspaceId)
  print(`Gelöscht: "${plan.band.workspaceName}" (${plan.band.workspaceId}).`)
  if (copy) print(`Eine Kopie liegt in ${copy} - zurück mit: npm run backup:restore -w node-host -- ${copy.replace(/\/databases\/[^/]+$/, '')} ${'stageboard-' + plan.band.workspaceId}`)
  return 0
}
