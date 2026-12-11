import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { audioStorageDir } from './audioStore.js'
import { writeBandZip } from './backupWriter.js'
import type { HostDatabases } from './database.js'
import { workspaceDbName } from 'sync-host'

/**
 * Keeps a band that is about to be deleted (#362: a deleted band stays recoverable). The built-in database host destroys a
 * deleted database for good, so every delete writes a copy first - the band ZIP every backup is (#363), with its audio, so
 * `npm run backup:restore` (with the band code) or the app brings the band back. Returns the file, or null when there is no such
 * database (nothing to keep).
 */
export async function saveDeletedBand(
  config: HostDatabases,
  workspaceId: string,
  stateDir: string,
  now: () => Date = () => new Date(),
  audioDir: string = audioStorageDir(),
): Promise<string | null> {
  if (!(await config.open(workspaceDbName(workspaceId)))) return null
  const folder = join(stateDir, 'deleted-bands')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const written = await writeBandZip(config, workspaceId, folder, audioDir, now())
  return written?.file ?? null
}
