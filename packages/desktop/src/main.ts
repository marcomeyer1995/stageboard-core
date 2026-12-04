import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { X509Certificate } from 'node:crypto'
import { request } from 'node:https'
import type { TLSSocket } from 'node:tls'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, utilityProcess, type UtilityProcess } from 'electron'
import { hostEnvironment } from './hostEnvironment.js'
import { ensureCertificate, isOwnCertificate, type HostCertificate } from './tls.js'

/**
 * StageBoard for the desktop (#780, docs/33): starts the host in a utility process and shows the app in its own window. The window talks to
 * its own host over https://127.0.0.1 and accepts that host's certificate only. Closing the window stops the host.
 */

const HOST_ENTRY = fileURLToPath(new URL('./host.js', import.meta.url))
const READY_TIMEOUT_MS = 60_000

let host: UtilityProcess | null = null
let window: BrowserWindow | null = null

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

  window = new BrowserWindow({ width: 1280, height: 800, title: 'StageBoard', backgroundColor: '#111111', show: false })
  window.once('ready-to-show', () => window?.show())
  window.on('closed', () => {
    window = null
  })
  await waitForHost(port, cert)
  await window.loadURL(`https://127.0.0.1:${port}/`)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => host?.kill())
  app.whenReady().then(start).catch((err: unknown) => {
    console.error('StageBoard could not start', err)
    app.quit()
  })
}
