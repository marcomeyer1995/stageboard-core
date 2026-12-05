import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { X509Certificate } from 'node:crypto'
import { request } from 'node:https'
import type { TLSSocket } from 'node:tls'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, Menu, nativeImage, Tray, utilityProcess, type UtilityProcess } from 'electron'
import { applyAutostart, HIDDEN } from './autostart.js'
import { hostEnvironment } from './hostEnvironment.js'
import { loadSettings, saveSettings, type DesktopSettings } from './settings.js'
import { ensureCertificate, isOwnCertificate, type HostCertificate } from './tls.js'

/**
 * StageBoard for the desktop (#780, docs/33): starts the host in a utility process and shows the app in its own window. The window talks to
 * its own host over https://127.0.0.1 and accepts that host's certificate only. Closing the window keeps the host running for the band's
 * devices - the tray icon opens the window again or quits; starting StageBoard again also brings the window back.
 */

const HOST_ENTRY = fileURLToPath(new URL('./host.js', import.meta.url))
const READY_TIMEOUT_MS = 60_000

const ICON = fileURLToPath(new URL('../icon.png', import.meta.url))

let host: UtilityProcess | null = null
let window: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let settings: DesktopSettings

/** Resolves once the host answers /time with our certificate (compared by fingerprint, it has no chain) - or rejects after a minute. */
function waitForHost(port: number, cert: HostCertificate): Promise<void> {
  const started = Date.now()
  const own = new X509Certificate(cert.cert).fingerprint256
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = request({ host: '127.0.0.1', port, path: '/time', rejectUnauthorized: false, timeout: 2_000 }, (res) => {
        res.resume()
        const shown = (res.socket as TLSSocket).getPeerCertificate().fingerprint256
        if (res.statusCode === 200 && shown === own) resolve()
        else retry()
      })
      req.on('error', retry)
      req.on('timeout', () => req.destroy())
      req.end()
    }
    const retry = () => {
      if (Date.now() - started > READY_TIMEOUT_MS) reject(new Error(`host did not answer on port ${port}`))
      else setTimeout(attempt, 300)
    }
    attempt()
  })
}

async function start(): Promise<void> {
  const data = app.getPath('userData')
  settings = await loadSettings(data)
  // Again on every start while on: the AppImage may have moved since it was turned on.
  if (settings.autostart) await applyAutostart(true, autostartOptions())
  const stateDir = join(data, 'host')
  await mkdir(stateDir, { recursive: true })
  const cert = await ensureCertificate(join(data, 'tls'))
  const env = hostEnvironment(process.env, { stateDir, certFile: cert.certFile, keyFile: cert.keyFile })
  const port = Number(env.PORT)

  app.on('certificate-error', (event, _webContents, _url, _error, certificate, callback) => {
    const own = isOwnCertificate(certificate.data, cert.cert)
    if (own) event.preventDefault()
    callback(own)
  })

  const log = createWriteStream(join(data, 'host.log'), { flags: 'a' })
  host = utilityProcess.fork(HOST_ENTRY, [], { cwd: env.STAGEBOARD_STATE_DIR, env, stdio: 'pipe', serviceName: 'StageBoard Host' })
  host.stdout?.pipe(log)
  host.stderr?.pipe(log)
  host.on('exit', (code) => {
    host = null
    if (code !== 0) console.error(`StageBoard host stopped (${code}), see ${join(data, 'host.log')}`)
    app.quit()
  })

  window = new BrowserWindow({ width: 1280, height: 800, title: 'StageBoard', icon: ICON, backgroundColor: '#111111', show: false })
  // Started with the computer: the host runs, the window waits in the tray.
  if (!process.argv.includes(HIDDEN)) window.once('ready-to-show', () => window?.show())
  // Closing hides: the band's devices still need the host. Quit from the tray.
  window.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    window?.hide()
  })
  makeTray()
  await waitForHost(port, cert)
  await window.loadURL(`https://127.0.0.1:${port}/`)
}

function showWindow(): void {
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/** What starts StageBoard with the computer: the AppImage itself on Linux (APPIMAGE), else this executable. */
function autostartOptions(): Parameters<typeof applyAutostart>[1] {
  return { platform: process.platform, executable: process.env.APPIMAGE ?? process.execPath, loginItems: app }
}

/** The tray's few words, in the system's language - German or English, like the app. */
function trayText(): { open: string; quit: string; tooltip: string; autostart: string; autoUpdate: string } {
  return app.getLocale().startsWith('de')
    ? { open: 'StageBoard öffnen', quit: 'Beenden (stoppt den Host)', tooltip: 'StageBoard Host', autostart: 'Mit dem Rechner starten', autoUpdate: 'Automatisch aktualisieren' }
    : { open: 'Open StageBoard', quit: 'Quit (stops the host)', tooltip: 'StageBoard Host', autostart: 'Start with the computer', autoUpdate: 'Update automatically' }
}

async function change(next: Partial<DesktopSettings>): Promise<void> {
  const before = settings
  settings = { ...settings, ...next }
  try {
    if (next.autostart !== undefined) await applyAutostart(next.autostart, autostartOptions())
    await saveSettings(app.getPath('userData'), settings)
  } catch (err) {
    console.error('StageBoard could not change a setting', err)
    settings = before
  }
  updateTrayMenu()
}

function updateTrayMenu(): void {
  const text = trayText()
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: text.open, click: showWindow },
      { type: 'separator' },
      // Only an installed app can start itself; a development run would register the bare Electron.
      { label: text.autostart, type: 'checkbox', checked: settings.autostart, enabled: app.isPackaged, click: (item) => void change({ autostart: item.checked }) },
      { label: text.autoUpdate, type: 'checkbox', checked: settings.autoUpdate, click: (item) => void change({ autoUpdate: item.checked }) },
      { type: 'separator' },
      { label: text.quit, click: () => app.quit() },
    ]),
  )
}

function makeTray(): void {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 24, height: 24 }))
  tray.setToolTip(trayText().tooltip)
  updateTrayMenu()
  tray.on('click', showWindow)
}

// A data folder of its own when asked - for test runs, so they never touch a real install's band data or certificate.
if (process.env.STAGEBOARD_DESKTOP_DATA) app.setPath('userData', process.env.STAGEBOARD_DESKTOP_DATA)

// `StageBoard --quit` stops a running StageBoard (and its host) - for scripts, the uninstaller and tests; started alone it does nothing.
const QUIT = '--quit'

if (!app.requestSingleInstanceLock() || process.argv.includes(QUIT)) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => (argv.includes(QUIT) ? app.quit() : showWindow()))
  // The host lives on without a window; only quit (tray, --quit) ends the app.
  app.on('window-all-closed', () => {})
  app.on('before-quit', () => {
    quitting = true
    tray?.destroy()
    host?.kill()
  })
  app.whenReady().then(start).catch((err: unknown) => {
    console.error('StageBoard could not start', err)
    app.quit()
  })
}
