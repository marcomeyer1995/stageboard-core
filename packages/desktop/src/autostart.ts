import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Starting with the computer (#780). Windows and Mac have Electron's login items; Linux has the XDG autostart folder, with a .desktop file
 * pointing at the AppImage. Either way StageBoard starts with `--hidden`: the host runs, the window stays in the tray.
 */

export const HIDDEN = '--hidden'

export interface LoginItems {
  setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[] }): void
}

/** The XDG autostart entry - `executable` is the AppImage (or the binary when unpacked). */
export function linuxAutostartEntry(executable: string): string {
  const quoted = `"${executable.replace(/(["`$\\])/g, '\\$1')}"`
  return ['[Desktop Entry]', 'Type=Application', 'Name=StageBoard', 'Comment=StageBoard host', `Exec=${quoted} ${HIDDEN}`, 'Icon=stageboard', 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n')
}

export function linuxAutostartFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'stageboard.desktop')
}

/** Turns starting with the computer on or off. */
export async function applyAutostart(enabled: boolean, options: { platform: NodeJS.Platform; executable: string; loginItems: LoginItems; env?: NodeJS.ProcessEnv }): Promise<void> {
  if (options.platform !== 'linux') {
    options.loginItems.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN] })
    return
  }
  const file = linuxAutostartFile(options.env)
  if (!enabled) {
    if (existsSync(file)) await rm(file)
    return
  }
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, linuxAutostartEntry(options.executable))
}
