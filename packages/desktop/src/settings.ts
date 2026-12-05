import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The desktop app's own choices (#780), kept in its data folder. Both off until someone turns them on. */
export interface DesktopSettings {
  /** Start with the computer - the host only, the window stays in the tray. */
  autostart: boolean
  /** Install new versions by itself. */
  autoUpdate: boolean
}

export const DEFAULT_SETTINGS: DesktopSettings = { autostart: false, autoUpdate: false }

const FILE = 'desktop-settings.json'

/** The saved settings - anything missing or unreadable counts as off. */
export async function loadSettings(dir: string): Promise<DesktopSettings> {
  const file = join(dir, FILE)
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS }
  try {
    const saved: unknown = JSON.parse(await readFile(file, 'utf8'))
    const value = (key: keyof DesktopSettings) => (typeof saved === 'object' && saved !== null && (saved as Record<string, unknown>)[key] === true)
    return { autostart: value('autostart'), autoUpdate: value('autoUpdate') }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function saveSettings(dir: string, settings: DesktopSettings): Promise<void> {
  await writeFile(join(dir, FILE), JSON.stringify(settings, null, 2) + '\n')
}
