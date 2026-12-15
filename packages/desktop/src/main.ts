import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { request } from 'node:https'
import { hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { TLSSocket } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, protocol, session, shell, Tray, utilityProcess, type UtilityProcess } from 'electron'
import { applyAutostart, HIDDEN } from './autostart.js'
import { serveBundled } from './bundledApp.js'
import { discoverHosts } from './discovery.js'
import { DEFAULT_PORT, hostEnvironment } from './hostEnvironment.js'
import { createNearby, type Nearby, type NearbyAddress, type OwnAnnouncement } from './nearby.js'
import { createDesktopNetwork, newHotspot, type DesktopNetwork } from './network.js'
import { fingerprintOf } from './hostProbe.js'
import { fingerprintOfPem, PinStore } from './pins.js'
import { loadSettings, saveSettings, type DesktopSettings } from './settings.js'
import { createUpdates, UPDATER_SESSION, type UpdateState } from './updates.js'
import { ensureCertificate, isOwnCertificate, type HostCertificate } from './tls.js'

/**
 * StageBoard for the desktop (#780, docs/33). The window shows the app the package brings along, as https://localhost - like the Android
 * shell - and pairs with the band's host by certificate. The computer announces itself as a device nearby (docs/39, nearby.ts); when the
 * band's role makes it host or backup (#1132, decided by the page), node-host also runs in a utility process and the app pairs with it by
 * itself. Closing the window keeps the app (and a host) running in the tray; quit from the tray or with --quit.
 */

const HOST_ENTRY = fileURLToPath(new URL('./host.js', import.meta.url))
const PRELOAD = fileURLToPath(new URL('./preload.cjs', import.meta.url))
const BUNDLED_APP = fileURLToPath(new URL('../../stage-pwa/dist', import.meta.url))
const ICON = fileURLToPath(new URL('../icon.png', import.meta.url))
const APP_ORIGIN = 'https://localhost'
const READY_TIMEOUT_MS = 60_000
/** What the app may ask the browser for: MIDI devices, camera (QR codes) and microphone, full screen, notifications. */
const PERMISSIONS = new Set(['midi', 'midiSysex', 'media', 'fullscreen', 'notifications', 'clipboard-sanitized-write'])

let window: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let settings: DesktopSettings
let pins: PinStore
let cert: HostCertificate | null = null
let host: { process: UtilityProcess; port: number; ready: boolean } | null = null
let nearby: Nearby | null = null
let network: DesktopNetwork | null = null
let updateState: UpdateState = { available: null, ready: null }
// Only an installed app updates itself, and only as a player: a host's updates come from elsewhere (GitHub releases, a later step).
// A Mac installs an update only when it is signed with a Developer ID (#892) - until then the Mac app is updated by hand.
const SELF_UPDATES = process.platform !== 'darwin'
const updates = createUpdates({
  enabled: () => SELF_UPDATES && app.isPackaged && !settings.host,
  automatic: () => settings.autoUpdate,
  changed: (state) => {
    updateState = state
    updateTrayMenu()
  },
  log: (message) => console.error(message),
})

// https://localhost is the app's own origin, served from the package (registered before ready, as Electron requires).
protocol.registerSchemesAsPrivileged([{ scheme: 'https', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])

/** Resolves once the host answers /time with our certificate (compared by fingerprint, it has no chain) - or rejects after a minute. */
function waitForHost(port: number, own: HostCertificate): Promise<void> {
  const started = Date.now()
  const fingerprint = fingerprintOfPem(own.cert)
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = request({ host: '127.0.0.1', port, path: '/time', rejectUnauthorized: false, timeout: 2_000 }, (res) => {
        res.resume()
        const shown = (res.socket as TLSSocket).getPeerCertificate().fingerprint256?.replace(/:/g, '').toLowerCase()
        if (res.statusCode === 200 && shown === fingerprint) resolve()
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

async function startHost(): Promise<void> {
  if (host) return
  const data = app.getPath('userData')
  const stateDir = join(data, 'host')
  await mkdir(stateDir, { recursive: true })
  cert ??= await ensureCertificate(join(data, 'tls'))
  const env = hostEnvironment(process.env, { stateDir, certFile: cert.certFile, keyFile: cert.keyFile }, true, settings.hostId)
  const log = createWriteStream(join(data, 'host.log'), { flags: 'a' })
  const child = utilityProcess.fork(HOST_ENTRY, [], { cwd: env.STAGEBOARD_STATE_DIR, env, stdio: 'pipe', serviceName: 'StageBoard Host' })
  child.stdout?.pipe(log)
  child.stderr?.pipe(log)
  const running = { process: child, port: Number(env.PORT), ready: false }
  host = running
  child.on('exit', (code) => {
    if (host === running) host = null
    if (quitting) return
    if (code !== 0) console.error(`StageBoard host stopped (${code}), see ${join(data, 'host.log')}`)
    updateTrayMenu()
    reportHostStatus()
  })
  await waitForHost(running.port, cert)
  running.ready = true
}

function stopHost(): void {
  host?.process.kill()
  host = null
}

/** The app's window: the bundled app, talking only to pinned hosts (or ones with a public certificate). */
function makeWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'StageBoard',
    icon: ICON,
    backgroundColor: '#111111',
    show: false,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  // Started with the computer: the window waits in the tray.
  if (!process.argv.includes(HIDDEN)) win.once('ready-to-show', () => win.show())
  // Closing hides: a host keeps serving the band's devices, a player keeps its place. Quit from the tray.
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
  })
  // Links out of the app open in the system browser; the window itself stays on the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) event.preventDefault()
  })
  return win
}

function setUpSession(): void {
  // The app's own files for https://localhost; everything else goes out to the network as usual.
  protocol.handle('https', (req) => (new URL(req.url).host === 'localhost' ? serveBundled(BUNDLED_APP, req.url) : net.fetch(req, { bypassCustomProtocolHandlers: true })))
  // A host's self-signed certificate counts when it is pinned (or is this computer's own host); anything else is checked the usual way.
  // The same for the updater, which downloads in a session of its own (electron-updater's NET_SESSION_NAME).
  const verify: Parameters<typeof session.defaultSession.setCertificateVerifyProc>[0] = (req, callback) => {
    const own = cert !== null && (req.hostname === '127.0.0.1' || req.hostname === 'localhost') && isOwnCertificate(req.certificate.data, cert.cert)
    callback(own || pins.trusts(req.hostname, req.certificate.data) ? 0 : -3)
  }
  session.defaultSession.setCertificateVerifyProc(verify)
  session.fromPartition(UPDATER_SESSION, { cache: false }).setCertificateVerifyProc(verify)
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(PERMISSIONS.has(permission)))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => PERMISSIONS.has(permission))

  ipcMain.handle('host-trust:pin', async (_e, options: { host: string; fingerprint: string }) => pins.pin(options.host, options.fingerprint))
  ipcMain.handle('host-trust:pinned', (_e, options: { host: string }) => ({ fingerprint: pins.pinned(options.host) }))
  ipcMain.handle('host-trust:fingerprint-of', async (_e, options: { host: string }) => ({ fingerprint: await fingerprintOf(options.host) }))
  ipcMain.handle('host-discovery:discover', async (_e, options: { timeoutMs: number }) => ({ servers: await discoverHosts(Math.min(Math.max(options.timeoutMs, 500), 10_000)) }))
  ipcMain.handle('host-changed', (_e, url: unknown) => updates.hostChanged(typeof url === 'string' && /^https:\/\//.test(url) ? url : null))
  ipcMain.handle('own-host', () => (host?.ready && cert ? { host: `127.0.0.1:${host.port}`, fingerprint: fingerprintOfPem(cert.cert) } : null))
  // "This computer is the host" in the app's own settings - the same switch as the tray's.
  // The page runs the host when the band's role says so (#1132) - under the app's device id, so the computer is one device on the map.
  ipcMain.handle('host:status', () => hostStatus())
  ipcMain.handle('host:set', async (_e, on: unknown, hostId: unknown) => {
    const error = await change({ host: on === true, ...(typeof hostId === 'string' && hostId ? { hostId } : {}) })
    return { ...hostStatus(), error }
  })
  // Where this computer's host listens and which certificate it shows, running or not - announced while it may become host (#1132).
  ipcMain.handle('host:identity', async () => {
    cert ??= await ensureCertificate(join(app.getPath('userData'), 'tls'))
    return { port: Number(process.env.PORT ?? DEFAULT_PORT), fingerprint: fingerprintOfPem(cert.cert), address: lanAddress() }
  })
  // The computer as a device nearby (docs/39): the page says what to announce, the main process speaks mDNS and reports what it hears.
  ipcMain.handle('nearby:announce', (_e, own: OwnAnnouncement) => nearbyOf().announce({ name: String(own.name), txt: stringRecord(own.txt) }))
  ipcMain.handle('nearby:stop-announcing', () => nearby?.stopAnnouncing())
  ipcMain.handle('nearby:watch', () => nearbyOf().watch())
  // The network page (docs/39 layer 1): status, the Wi-Fi networks around, joining one, the band hotspot.
  ipcMain.handle('network:status', () => networkOf().status())
  ipcMain.handle('network:scan', () => networkOf().scan())
  ipcMain.handle('network:join', (_e, options: { ssid: unknown; password: unknown }) => networkOf().join({ ssid: String(options.ssid), password: typeof options.password === 'string' ? options.password : '' }))
  ipcMain.handle('network:start-hotspot', async () => {
    const hotspot = await networkOf().startHotspot()
    // The devices nearby (and the host) are announced in the hotspot too - give it a moment for its address.
    for (const wait of [1_000, 3_000, 8_000]) setTimeout(() => nearby?.refresh(), wait)
    return hotspot
  })
  ipcMain.handle('network:stop-hotspot', async () => {
    await networkOf().stopHotspot()
    nearby?.refresh()
  })
  ipcMain.handle('network:open-wifi-panel', () => openWifiSettings())
}

function networkOf(): DesktopNetwork {
  network ??= createDesktopNetwork({
    platform: process.platform,
    hotspot: async () => {
      if (!settings.hotspot) {
        settings = { ...settings, hotspot: newHotspot() }
        await saveSettings(app.getPath('userData'), settings)
      }
      return settings.hotspot!
    },
    addresses: ipv4Addresses,
    online: () => net.isOnline(),
  })
  return network
}

/** The system's own Wi-Fi settings. */
async function openWifiSettings(): Promise<void> {
  if (process.platform === 'win32') await shell.openExternal('ms-settings:network-wifi')
  else if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.Wi-Fi-Settings.extension')
  else {
    const { spawn } = await import('node:child_process')
    // GNOME's panel where there is one, else NetworkManager's own editor.
    const child = spawn('gnome-control-center', ['wifi'], { detached: true, stdio: 'ignore' })
    child.on('error', () => spawn('nm-connection-editor', [], { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref())
    child.unref()
  }
}

/** Every non-internal IPv4 address with its interface. */
function ipv4Addresses(): { name: string; address: string }[] {
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ name, address: a.address })))
}

function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) return {}
  return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'))
}

/** The computer's LAN address (IPv4), or null without a network - not the address in its own hotspot. */
function lanAddress(): string | null {
  const hotspot = network?.hotspotAddress() ?? null
  return ipv4Addresses().find((a) => a.address !== hotspot)?.address ?? null
}

/** Where the devices nearby are announced and heard: the LAN, and the computer's own hotspot while it is open. */
function nearbyAddresses(): NearbyAddress[] {
  const lan = lanAddress()
  const hotspot = network?.hotspotAddress() ?? null
  return [...(lan ? [{ address: lan, hotspot: false }] : []), ...(hotspot ? [{ address: hotspot, hotspot: true }] : [])]
}

function toPage(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload)
}

function nearbyOf(): Nearby {
  nearby ??= createNearby({
    addresses: nearbyAddresses,
    // node-host answers for the host on the LAN only; in the computer's hotspot the app does, so players find it there (#351).
    hostService: () => (host?.ready && cert ? { instance: process.env.MDNS_INSTANCE ?? hostname().split('.')[0] ?? hostname(), port: host.port, fingerprint: fingerprintOfPem(cert.cert) } : null),
    target: `${hostname().replace(/\.local$/, '').replace(/[^A-Za-z0-9-]/g, '-')}.local`,
    found: (device) => toPage('nearby:device', device),
    lost: (service) => toPage('nearby:lost', { service }),
    log: (message) => console.error(message),
    beforeListen: hintFirewall,
  })
  return nearby
}

/**
 * Windows asks once whether StageBoard may use the network, the first time it listens (5353 for the devices nearby, later a host's port -
 * one answer covers both). Say beforehand what to choose, once per install; other systems do not ask.
 */
async function hintFirewall(): Promise<void> {
  if (process.platform !== 'win32' || settings.firewallHinted) return
  const text = trayText()
  const hint = { type: 'info' as const, title: 'StageBoard', message: text.firewallTitle, detail: text.firewall }
  await (window?.isVisible() ? dialog.showMessageBox(window, hint) : dialog.showMessageBox(hint))
  settings = { ...settings, firewallHinted: true }
  await saveSettings(app.getPath('userData'), settings).catch(() => undefined)
}

/** What the app's host switch shows: on or off, and the address the band's devices reach this computer at. */
function hostStatus(): { running: boolean; url: string | null } {
  if (!host?.ready) return { running: false, url: null }
  const lan = lanAddress()
  return { running: true, url: lan ? `https://${lan}${host.port === 443 ? '' : `:${host.port}`}` : null }
}

/** Tells the page the host was switched (from the tray, or it stopped by itself), so its switch follows. */
function reportHostStatus(): void {
  toPage('host:status', hostStatus())
}

async function start(): Promise<void> {
  const data = app.getPath('userData')
  settings = await loadSettings(data)
  pins = await PinStore.open(data)
  // Again on every start while on: the AppImage may have moved since it was turned on.
  if (settings.autostart) await applyAutostart(true, autostartOptions())
  setUpSession()
  window = makeWindow()
  makeTray()
  // The host first, so the app finds it ready and pairs with it.
  if (settings.host) await startHost().catch((err: unknown) => console.error('StageBoard host could not start', err))
  await window.loadURL(`${APP_ORIGIN}/`)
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
function trayText() {
  return app.getLocale().startsWith('de')
    ? { update: (v: string) => `Update ${v} installieren`, updateReady: (v: string) => `Update ${v} jetzt installieren (startet neu)`, open: 'StageBoard öffnen', quit: 'Beenden', quitHost: 'Beenden (stoppt den Host)', tooltip: 'StageBoard', hostTooltip: 'StageBoard Host', firewallTitle: 'StageBoard im Netzwerk', firewall: 'Windows fragt gleich, ob StageBoard Verbindungen annehmen darf. Bitte beide Haken setzen (private und öffentliche Netzwerke) und „Zugriff zulassen“ wählen - ein Hotspot gilt für Windows als öffentlich. Sonst sehen die Geräte der Band diesen Rechner nicht, und als Host wäre er für sie nicht erreichbar.', autostart: 'Mit dem Rechner starten', autoUpdate: 'Automatisch aktualisieren' }
    : { update: (v: string) => `Install update ${v}`, updateReady: (v: string) => `Install update ${v} now (restarts)`, open: 'Open StageBoard', quit: 'Quit', quitHost: 'Quit (stops the host)', tooltip: 'StageBoard', hostTooltip: 'StageBoard Host', firewallTitle: 'StageBoard on the network', firewall: 'Windows will ask whether StageBoard may accept connections. Please tick both boxes (private and public networks) and choose “Allow access” - Windows counts a hotspot as public. Otherwise the band’s devices do not see this computer, and as a host it would be out of their reach.', autostart: 'Start with the computer', autoUpdate: 'Update automatically' }
}

/** Applies a setting from the tray or the app; resolves with the reason it failed, or null. */
async function change(next: Partial<DesktopSettings>): Promise<string | null> {
  const before = settings
  settings = { ...settings, ...next }
  try {
    if (next.autostart !== undefined) await applyAutostart(next.autostart, autostartOptions())
    await saveSettings(app.getPath('userData'), settings)
    // Another id while it runs: the host starts again under the new one.
    if (host && next.hostId !== undefined && next.hostId !== before.hostId) stopHost()
    if (next.host === true) {
      await hintFirewall()
      await startHost()
    }
    if (next.host === false) stopHost()
    if (next.autoUpdate !== undefined || next.host !== undefined) await updates.settingChanged()
  } catch (err) {
    console.error('StageBoard could not change a setting', err)
    settings = before
    if (next.host === true) stopHost()
    return err instanceof Error ? err.message : String(err)
  } finally {
    updateTrayMenu()
    if (next.host !== undefined) reportHostStatus()
  }
  return null
}

function updateTrayMenu(): void {
  if (!tray) return
  const text = trayText()
  tray.setToolTip(host ? text.hostTooltip : text.tooltip)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: text.open, click: showWindow },
      ...(updateState.ready ? [{ label: text.updateReady(updateState.ready), click: () => updates.installNow() }] : updateState.available ? [{ label: text.update(updateState.available), click: () => updates.installNow() }] : []),
      { type: 'separator' },
      // Only an installed app can start itself; a development run would register the bare Electron.
      { label: text.autostart, type: 'checkbox', checked: settings.autostart, enabled: app.isPackaged, click: (item) => void change({ autostart: item.checked }) },
      ...(SELF_UPDATES ? [{ label: text.autoUpdate, type: 'checkbox' as const, checked: settings.autoUpdate, click: (item: Electron.MenuItem) => void change({ autoUpdate: item.checked }) }] : []),
      { type: 'separator' },
      { label: host ? text.quitHost : text.quit, click: () => app.quit() },
    ]),
  )
}

function makeTray(): void {
  // The Mac's menu bar is lower than a taskbar.
  const size = process.platform === 'darwin' ? 18 : 24
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: size, height: size }))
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
  // Lives on without a window; only quit (tray, --quit) ends the app.
  app.on('window-all-closed', () => {})
  // A Mac: clicking the app in the Dock brings the window back.
  app.on('activate', showWindow)
  // No menu bar: without a menu of its own Electron shows its default one (File/Edit/View/Window, in English) - everything a
  // musician needs is in the app itself. A Mac keeps its menu: copy, paste and Cmd+Q live there.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  app.on('before-quit', () => {
    quitting = true
    tray?.destroy()
    tray = null
    stopHost()
    void nearby?.stop()
  })
  app.whenReady().then(start).catch((err: unknown) => {
    console.error('StageBoard could not start', err)
    app.quit()
  })
}
