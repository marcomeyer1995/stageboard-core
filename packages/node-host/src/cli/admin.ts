/**
 * The host's break-glass commands from a shell on the host (admin/index.ts):
 *
 *   npm run band:delete -w node-host -- …       npm run admin:reset -w node-host -- …
 *   npm run tracks:convert -w node-host -- …    npm run backup:restore -w node-host -- …
 *
 * The running host does the work (it alone opens the database files); this only sends the command and prints the answer. It
 * reaches the host on this machine, pinned to the host's own certificate, with the host admin's login from the service's
 * environment (serviceEnv.ts) - nothing to type, and no credential is ever printed.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { certFingerprint } from '../certFingerprint.js'
import { createPinnedFetch } from '../pinnedFetch.js'
import { serviceEnvironment } from './serviceEnv.js'

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2)
  if (!command) throw new Error('Aufruf: admin.ts <Befehl> [Argumente]')
  const service = serviceEnvironment()
  const env = (key: string, fallback: string) => process.env[key] ?? service[key] ?? fallback
  const port = Number(env('PORT', '3001'))
  const certFile = fileURLToPath(new URL('../../../../certs/dev-cert.pem', import.meta.url))
  const pinned = createPinnedFetch(certFingerprint(readFileSync(certFile, 'utf8')))
  const login = Buffer.from(`${env('STAGEBOARD_DB_USER', 'admin')}:${env('STAGEBOARD_DB_PASSWORD', 'admin')}`).toString('base64')
  const response = await pinned(`https://127.0.0.1:${port}/host/admin/run`, {
    method: 'POST',
    headers: { authorization: `Basic ${login}`, 'content-type': 'application/json' },
    body: JSON.stringify({ command, args }),
  }).catch((error: unknown) => {
    throw new Error(`Der Host antwortet nicht auf Port ${port} (läuft er? systemctl --user status stageboard): ${error instanceof Error ? error.message : String(error)}`)
  })
  const answer = (await response.json().catch(() => null)) as { output?: string[]; exitCode?: number; message?: string } | null
  if (!response.ok || !answer?.output) throw new Error(answer?.message ?? `Der Host lehnt ab: HTTP ${response.status}`)
  for (const line of answer.output) console.log(line)
  process.exitCode = answer.exitCode ?? 1
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
