/**
 * The Headless Host (#1084, docs/33 §3): the host the desktop package brings along, without window or tray - for a box without a screen
 * (a server, a Raspberry Pi, a NAS). Started by `stageboard-headless` (linux/), which runs the package's Electron as plain Node
 * (ELECTRON_RUN_AS_NODE), so no display is needed. Node only - nothing from Electron is loaded here.
 *
 * The same host as in the app's window, with two differences: its data folder (headlessPaths), and it is not "windowed" - so it makes a
 * host code and prints it when it starts (#1082).
 */
import { mkdir } from 'node:fs/promises'
import { headlessPaths, hostEnvironment } from './hostEnvironment.js'
import { ensureCertificate } from './tls.js'

const { stateDir, tlsDir } = headlessPaths(process.env)
await mkdir(stateDir, { recursive: true })
const cert = await ensureCertificate(tlsDir)
Object.assign(process.env, hostEnvironment(process.env, { stateDir, certFile: cert.certFile, keyFile: cert.keyFile }, false))
process.chdir(stateDir)
console.log(`StageBoard Headless Host - Daten in ${stateDir}, Port ${process.env.PORT}`)

// The host's own children (the add-on sandbox, yt-dlp's JavaScript runtime) start process.execPath - Electron, which must behave as Node.
process.env.ELECTRON_RUN_AS_NODE = '1'
// By path, not by package name: the package ships node-host at the same place relative to this file (scripts/stage.mjs). Imported only
// now, after its environment is set.
const { main } = await import('../../node-host/dist/index.js')
await main()
