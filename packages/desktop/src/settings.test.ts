import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyAutostart, linuxAutostartEntry, linuxAutostartFile } from './autostart.js'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings.js'

const temp = () => mkdtemp(join(tmpdir(), 'sb-desk-'))

describe('the desktop settings (#780)', () => {
  it('are off until someone turns them on, and kept', async () => {
    const dir = await temp()
    expect(await loadSettings(dir)).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toEqual({ host: false, hostId: null, autostart: false, autoUpdate: false, firewallHinted: false, hotspot: null })
    const saved = { host: true, hostId: 'device-1', autostart: true, autoUpdate: false, firewallHinted: true, hotspot: { ssid: 'StageBoard-AB12', password: 'abcdefghjkmn' } }
    await saveSettings(dir, saved)
    expect(await loadSettings(dir)).toEqual(saved)
  })

  it('count a broken file as off', async () => {
    const dir = await temp()
    await writeFile(join(dir, 'desktop-settings.json'), '{ nope')
    expect(await loadSettings(dir)).toEqual(DEFAULT_SETTINGS)
    await writeFile(join(dir, 'desktop-settings.json'), '{"autostart":"yes"}')
    expect((await loadSettings(dir)).autostart).toBe(false)
    await writeFile(join(dir, 'desktop-settings.json'), '{"hostId":42}')
    expect((await loadSettings(dir)).hostId).toBeNull()
  })
})

describe('starting with the computer (#780)', () => {
  it('on Linux writes and removes an XDG autostart entry for the AppImage, started hidden', async () => {
    const env = { XDG_CONFIG_HOME: await temp() }
    const loginItems = { setLoginItemSettings: () => expect.unreachable() }
    await applyAutostart(true, { platform: 'linux', executable: '/home/x/Apps/StageBoard.AppImage', loginItems, env })
    expect(await readFile(linuxAutostartFile(env), 'utf8')).toContain('Exec="/home/x/Apps/StageBoard.AppImage" --hidden')
    await applyAutostart(false, { platform: 'linux', executable: '/x', loginItems, env })
    await expect(readFile(linuxAutostartFile(env), 'utf8')).rejects.toThrow()
  })

  it('quotes a path with spaces and quotes', () => {
    expect(linuxAutostartEntry('/a b/"c"$.AppImage')).toContain('Exec="/a b/\\"c\\"\\$.AppImage" --hidden')
  })

  it('on Windows uses the login items, started hidden', async () => {
    const calls: unknown[] = []
    await applyAutostart(true, { platform: 'win32', executable: 'C:\\x.exe', loginItems: { setLoginItemSettings: (s) => calls.push(s) } })
    expect(calls).toEqual([{ openAtLogin: true, args: ['--hidden'] }])
  })
})
