import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The desktop app's own choices (#780), kept in its data folder. All off until someone turns them on. */
export interface DesktopSettings {
  /** This computer runs the band's host (or its backup): node-host runs in the background. Set by the page from the band's role (#1132),
   * kept so a start with the computer brings the host up before the page loads. */
  host: boolean
  /** The id the host runs under: the app's device id, so the computer is one device on the stage map (docs/39). Null until the page set it. */
  hostId: string | null
  /** Windows was told once what to choose when it asks about its firewall. */
  firewallHinted: boolean
  /** Start with the computer - the host only, the window stays in the tray. */
  autostart: boolean
  /** Install new versions by itself. */
  autoUpdate: boolean
}

export const DEFAULT_SETTINGS: DesktopSettings = { host: false, hostId: null, autostart: false, autoUpdate: false, firewallHinted: false }

const FILE = 'desktop-settings.json'

/** The saved settings - anything missing or unreadable counts as off (and no host id). */
export async function loadSettings(dir: string): Promise<DesktopSettings> {
  const file = join(dir, FILE)
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS }
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'))
    const record = typeof saved === 'object' && saved !== null ? (saved as Record<string, unknown>) : {}
    const value = (key: 'host' | 'autostart' | 'autoUpdate' | 'firewallHinted') => record[key] === true
    const hostId = typeof record.hostId === 'string' && record.hostId.length > 0 ? record.hostId : null
    return { host: value('host'), hostId, autostart: value('autostart'), autoUpdate: value('autoUpdate'), firewallHinted: value('firewallHinted') }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(dir: string, settings: DesktopSettings): Promise<void> {
  await writeFile(join(dir, FILE), JSON.stringify(settings, null, 2) + '\n')
}
