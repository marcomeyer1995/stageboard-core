/**
 * What the host's commands from a shell (cli/admin.ts) run with: the Host service's own environment (its port, the host
 * admin's login), so they work from a plain shell without retyping any credential.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

/** The service's environment (PORT, STAGEBOARD_DB_USER / _PASSWORD) - read from the systemd user unit, kept in this process only. */
export function serviceEnvironment(): Record<string, string> {
  try {
    const out = execFileSync('systemctl', ['--user', 'show', 'stageboard', '--property=Environment', '--value'], {
      encoding: 'utf8',
    })
    const env: Record<string, string> = {}
    for (const match of out.matchAll(/(?:^|\s)([A-Z_][A-Z0-9_]*)=("[^"]*"|\S*)/g)) {
      env[match[1]] = match[2].replace(/^"|"$/g, '')
    }
    // The host admin's login lives in an EnvironmentFile (~/.config/stageboard/database.env), not in the
    // unit itself - read those files too (systemctl lists them as "path (ignore_errors=…)").
    const files = execFileSync('systemctl', ['--user', 'show', 'stageboard', '--property=EnvironmentFiles', '--value'], { encoding: 'utf8' })
    for (const path of files.split('\n').map((line) => line.replace(/\s*\(.*\)\s*$/, '').trim()).filter(Boolean)) {
      if (!existsSync(path)) continue
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        const match = /^\s*([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line)
        if (match) env[match[1]] = match[2].trim().replace(/^"|"$/g, '')
      }
    }
    return env
  } catch {
    return {}
  }
}
