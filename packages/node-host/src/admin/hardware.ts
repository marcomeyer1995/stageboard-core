/**
 * Host commands for the hardware's band (#1116), run by the host itself like the other break-glass commands (admin/index.ts):
 *
 *   npm run hardware:switch -w node-host                  # which band the hardware serves, and the bands there are
 *   npm run hardware:switch -w node-host -- <band-id>     # move the hardware to that band (never during a gig)
 *   npm run hardware:allow -w node-host                   # whether bands may take over the hardware from the app
 *   npm run hardware:allow -w node-host -- on|off         # allow / forbid it (off by default)
 *
 * From a shell on the host the switch is always allowed - except while a gig is running.
 */
import type { AdminContext } from './index.js'
import { listWorkspaces } from '../workspaceProvisioning.js'

export async function hardwareSwitch(args: string[], { database, print, activeWorkspaceId, hardware }: AdminContext): Promise<number> {
  const bands = await listWorkspaces(database)
  const active = activeWorkspaceId()
  const id = args.find((arg) => !arg.startsWith('--'))
  if (!id) {
    print('Die Hardware dieses Hosts arbeitet für:')
    for (const band of bands) print(`  ${band.workspaceId}  ${band.workspaceName}${band.workspaceId === active ? '  (aktiv)' : ''}`)
    print('\nUmstellen: npm run hardware:switch -w node-host -- <ID>')
    return 0
  }
  const band = bands.find((b) => b.workspaceId === id)
  if (!band) {
    print(`Keine Band mit der ID ${id} auf diesem Host.`)
    return 1
  }
  const refusal = await hardware.switchTo(band.workspaceId)
  if (refusal) {
    print(refusal)
    return 1
  }
  print(`Die Hardware arbeitet jetzt für "${band.workspaceName}" (${band.workspaceId}).`)
  return 0
}

export async function hardwareAllow(args: string[], { print, hardware }: AdminContext): Promise<number> {
  const value = args[0]
  if (value === undefined) {
    print(`Bands dürfen die Hardware übernehmen: ${hardware.policy.bandsMayTake() ? 'ja' : 'nein'}`)
    print('Ändern: npm run hardware:allow -w node-host -- on|off')
    return 0
  }
  if (value !== 'on' && value !== 'off') {
    print('Erwartet: on oder off')
    return 1
  }
  hardware.policy.setBandsMayTake(value === 'on')
  print(value === 'on' ? 'Bands dürfen die Hardware dieses Hosts jetzt aus der App übernehmen.' : 'Bands dürfen die Hardware dieses Hosts nicht mehr aus der App übernehmen.')
  return 0
}
