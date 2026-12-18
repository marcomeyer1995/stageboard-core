import type { BandAccounts } from 'sync-host'
import type { HostDatabases } from '../database.js'
import { convertTracks } from './convertTracks.js'
import { deleteBand } from './deleteBand.js'
import { hardwareAllow, hardwareSwitch } from './hardware.js'
import type { HardwareSwitchPolicy } from '../hardwareSwitch.js'
import { resetPin } from './resetPin.js'
import { restore } from './restore.js'

/**
 * The host's break-glass commands (#70, #363, #836): run **by the host itself**, asked for from a shell on the same machine
 * (`cli/admin.ts`, `POST /host/admin/run` - loopback only, with the host admin's login). They used to be separate processes
 * that reached the database over a port of its own; now only the host opens its files, and a command sees exactly what the
 * host sees (its band accounts, its active band).
 */
export interface AdminContext {
  database: HostDatabases
  /** One line of output for the person at the shell. */
  print: (line: string) => void
  activeWorkspaceId: () => string | null
  accountsFor: (workspaceId: string) => BandAccounts
  /** The hardware's band (#1116): the owner's permission, and the switch itself (null = done, else the reason it was refused). */
  hardware: { policy: HardwareSwitchPolicy; switchTo: (workspaceId: string) => Promise<string | null> }
}

/** A command: its arguments as typed, the exit code it ends with. */
export type AdminCommand = (args: string[], context: AdminContext) => Promise<number>

export const ADMIN_COMMANDS: Readonly<Record<string, AdminCommand>> = {
  'band:delete': deleteBand,
  'admin:reset': resetPin,
  'hardware:switch': hardwareSwitch,
  'hardware:allow': hardwareAllow,
  'tracks:convert': convertTracks,
  'backup:restore': restore,
}

/** Runs one command and collects what it printed. An error ends it with exit code 1 and its message as the last line. */
export async function runAdminCommand(command: string, args: string[], context: Omit<AdminContext, 'print'>): Promise<{ output: string[]; exitCode: number }> {
  const run = ADMIN_COMMANDS[command]
  if (!run) return { output: [`Unbekannter Befehl: ${command}. Bekannt: ${Object.keys(ADMIN_COMMANDS).join(', ')}`], exitCode: 2 }
  const output: string[] = []
  try {
    const exitCode = await run(args, { ...context, print: (line) => void output.push(line) })
    return { output, exitCode }
  } catch (error) {
    output.push(`Fehler: ${error instanceof Error ? error.message : String(error)}`)
    return { output, exitCode: 1 }
  }
}
