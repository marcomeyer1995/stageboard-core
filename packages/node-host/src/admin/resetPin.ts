/**
 * Host command, admin recovery (#70 break-glass): when no admin can get into a band any more -
 * every device's login gone at once, nobody left to press "Passwort zurücksetzen" in the app.
 * Run by the host itself on behalf of `npm run admin:reset` (admin/index.ts) - only someone with a
 * shell on the host and the host's admin login can ask for it.
 *
 *   npm run admin:reset -w node-host                                  # list bands
 *   npm run admin:reset -w node-host -- <band>                        # list its members
 *   npm run admin:reset -w node-host -- <band> <member>               # fresh PIN for an admin
 *   npm run admin:reset -w node-host -- <band> <member> --make-admin  # …and make them admin
 *
 * <band> is the band's id or exact name, <member> the profile id or the name as in the roster
 * (case-insensitive). The new 4-digit PIN is printed once - like "Passwort zurücksetzen" in the app.
 */
import { randomInt } from 'node:crypto'
import type { AdminContext } from './index.js'
import { allDocs, putDocWithRetry } from '../database.js'
import { listWorkspaces, workspaceDbName } from '../workspaceProvisioning.js'

export interface Band {
  workspaceId: string
  workspaceName: string
}

export interface Member {
  profileId: string
  name: string
  isAdmin: boolean
}

export type Request =
  | { kind: 'bands' }
  | { kind: 'members'; band: string }
  | { kind: 'reset'; band: string; member: string; makeAdmin: boolean }

/** What the arguments ask for (no lookups yet). */
export function parseArgs(args: string[]): Request {
  const positional = args.filter((arg) => !arg.startsWith('--'))
  if (positional.length === 0) return { kind: 'bands' }
  if (positional.length === 1) return { kind: 'members', band: positional[0]! }
  return { kind: 'reset', band: positional[0]!, member: positional.slice(1).join(' '), makeAdmin: args.includes('--make-admin') }
}

export function findBand(bands: Band[], query: string): Band | string {
  const band = bands.find((b) => b.workspaceId === query) ?? bands.find((b) => b.workspaceName === query)
  return band ?? `Keine Band "${query}" auf diesem Host. Ohne Angabe aufrufen, um alle Bands zu sehen.`
}

/** The member to reset, or why not: unknown, ambiguous, or not an admin without --make-admin. */
export function findMember(members: Member[], query: string, makeAdmin: boolean): Member | string {
  const byId = members.find((m) => m.profileId === query)
  const byName = members.filter((m) => m.name.toLowerCase() === query.toLowerCase())
  const member = byId ?? (byName.length === 1 ? byName[0] : undefined)
  if (!member) {
    return byName.length > 1
      ? `Mehrere Mitglieder heißen "${query}" - bitte die ID angeben.`
      : `Kein Mitglied "${query}" in dieser Band. Mit nur der Band aufrufen, um alle zu sehen.`
  }
  if (!member.isAdmin && !makeAdmin) {
    return `${member.name} ist kein Admin - nur Admins haben eine PIN. Mit --make-admin wird ${member.name} Admin (nur nötig, wenn kein Admin mehr erreichbar ist).`
  }
  return member
}

type ProfileDoc = { _id: string; _rev?: string; id?: string; name?: string; stageRoles?: string[] }

export async function resetPin(args: string[], { database, print, accountsFor }: AdminContext): Promise<number> {

  const request = parseArgs(args)
  const bands = await listWorkspaces(database)
  if (request.kind === 'bands') {
    print('Bands auf diesem Host:')
    for (const band of bands) print(`  ${band.workspaceId}  ${band.workspaceName}`)
    print('\nMitglieder einer Band: npm run admin:reset -w node-host -- <Band>')
    return 0
  }
  const band = findBand(bands, request.band)
  if (typeof band === 'string') throw new Error(band)
  const db = workspaceDbName(band.workspaceId)
  const profiles = await allDocs<ProfileDoc>(database, db, { startkey: 'profiles:', endkey: 'profiles:￰' })
  const members: Member[] = profiles.map((p) => ({ profileId: p.id!, name: p.name ?? '?', isAdmin: (p.stageRoles ?? []).includes('admin') }))

  if (request.kind === 'members') {
    print(`Mitglieder von "${band.workspaceName}":`)
    for (const m of members) print(`  ${m.profileId}  ${m.name}${m.isAdmin ? '  (Admin)' : ''}`)
    if (!members.some((m) => m.isAdmin)) print('\nKein Admin mehr - einem Mitglied mit --make-admin eine PIN geben.')
    print('\nNeue PIN: npm run admin:reset -w node-host -- <Band> <Mitglied>')
    return 0
  }

  const member = findMember(members, request.member, request.makeAdmin)
  if (typeof member === 'string') throw new Error(member)
  const accounts = accountsFor(band.workspaceId)
  const pin = randomInt(0, 10_000).toString().padStart(4, '0')
  await accounts.setPin(member.profileId, pin)
  if (!member.isAdmin) {
    await accounts.setAdmin(member.profileId, true)
    // The roster entry gets the admin role too, so the app shows it. Written by the host itself
    // (the roster validator does not apply to it) and re-read on a
    // conflict - a plain putDoc ignored a 409 and the roster silently stayed non-admin while this
    // still said "ist jetzt Admin" (#421 review).
    await putDocWithRetry<ProfileDoc>(database, db, `profiles:${member.profileId}`, (profile) => {
      if (!profile) throw new Error(`Roster-Eintrag von ${member.name} fehlt - Rechte gesetzt, aber in der App nicht als Admin sichtbar.`)
      return { ...profile, stageRoles: [...new Set([...(profile.stageRoles ?? []), 'admin'])] }
    })
  }
  print(`${member.name} in "${band.workspaceName}"${member.isAdmin ? '' : ' ist jetzt Admin'}.`)
  print(`Neue PIN: ${pin}`)
  print('In der App: Band beitreten, den Namen wählen, diese PIN eingeben - danach unter Einstellungen eine eigene PIN setzen.')
  print('Nach vielen Fehlversuchen ist das Konto ein paar Minuten gesperrt - dann warten oder: systemctl --user restart stageboard')
  return 0
}

