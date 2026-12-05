import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The desktop app's own choices (#780), kept in its data folder. All off until someone turns them on. */
export interface DesktopSettings {
  /** This computer is the band's host: node-host runs in the background. Off: the app is a player that pairs with the band's host. */
  host: boolean
  /** Start with the computer - the host only, the window stays in the tray. */
  autostart: boolean
  /** Install new versions by itself. */
  autoUpdate: boolean
}

export const DEFAULT_SETTINGS: DesktopSettings = { host: false, autostart: false, autoUpdate: false }

const FILE = 'desktop-settings.json'

/** The saved settings - anything missing or unreadable counts as off. */
export async function loadSettings(dir: string): Promise<DesktopSettings> {
  const file = join(dir, FILE)
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS }
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'))
    const value = (key: keyof DesktopSettings) => (typeof saved === 'object' && saved !== null && (saved as Record<string, unknown>)[key] === true)
    return { host: value('host'), autostart: value('autostart'), autoUpdate: value('autoUpdate') }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(dir: string, settings: DesktopSettings): Promise<void> {
  await writeFile(join(dir, FILE), JSON.stringify(settings, null, 2) + '\n')
}
