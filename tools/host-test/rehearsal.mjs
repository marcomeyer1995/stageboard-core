#!/usr/bin/env node
/**
 * A band rehearsal with a tablet as the only host (#777, #781, #782): the host tablet also plays (master), a phone follows.
 *
 *   SB_DEVICES=<usb devices.json> NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/rehearsal.mjs setup --host Fire --member Phone
 *
 * `setup` clears the isolated test app (de.stageboard.app.dev.test) on both devices, switches the host on on the host
 * tablet, founds a band there over HTTP (the laptop plays the admin's phone and never types a PIN), joins the member device
 * with the band code and seeds both apps. It writes the band into <out>/band.json for the later steps. Use USB serials in
 * SB_DEVICES: the run switches the host tablet's WiFi off, and CDP over wireless adb would go with it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import PouchDB from 'pouchdb-core'
import HttpAdapter from 'pouchdb-adapter-http'

PouchDB.plugin(HttpAdapter)

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const devices = JSON.parse(readFileSync(process.env.SB_DEVICES ?? new URL('../devices.json', import.meta.url), 'utf8'))
const named = (name) => {
  const d = devices.find((x) => x.name === name)
  if (!d) throw new Error(`no device ${name}`)
  return d
}
const host = named(arg('host', 'Fire'))
const member = named(arg('member', 'Phone'))
const OUT = arg('out', 'tools/host-test/out/rehearsal')
mkdirSync(OUT, { recursive: true })
const PKG = 'de.stageboard.app.dev.test'
const MAIN = `${PKG}/de.stageboard.app.MainActivity`
const PORT = 8443
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const adb = (d, ...args) => execFileSync('adb', ['-s', d.serial, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const cdp = (d, expr, timeout = 30_000) => {
  const out = execFileSync('node', ['tools/cdp/cdp.mjs', 'eval', d.name, expr, String(timeout)], { encoding: 'utf8', env: { ...process.env, STAGEBOARD_DEV_APP: PKG }, timeout: timeout + 30_000 }).trim().split('\n').pop()
  try {
    return JSON.parse(out)
  } catch {
    return out
  }
}
const call = async (url, path, init = {}) => {
  const response = await fetch(`${url}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(8000) })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { status: response.status, body }
}
const ipOf = (d) => adb(d, 'shell', 'ip', '-o', '-4', 'addr', 'show', 'wlan0').match(/inet (\d+\.\d+\.\d+\.\d+)/)?.[1]

async function setup() {
  for (const d of [host, member]) {
    try {
      adb(d, 'shell', 'pm', 'clear', PKG)
    } catch {
      adb(d, 'shell', 'am', 'force-stop', PKG)
      adb(d, 'shell', 'run-as', PKG, 'sh', '-c', "'rm -rf files databases app_webview shared_prefs no_backup cache code_cache'")
    }
    adb(d, 'shell', 'am', 'start', '-n', MAIN)
  }
  await sleep(9000)
  cdp(host, `localStorage.setItem('stageboard-host-port','${PORT}'); localStorage.setItem('stageboard-android-host','on'); location.reload(); 'ok'`)
  await sleep(14000)
  const H = `https://${ipOf(host)}:${PORT}`
  const time = await call(H, '/time').catch(() => null)
  if (time?.status !== 200) throw new Error(`the host tablet does not answer at ${H}`)
  const info = (await call(H, '/host/info')).body
  const band = `probe-${Date.now().toString(36)}`
  const founded = await call(H, '/workspaces', { method: 'POST', body: JSON.stringify({ workspaceId: band, founderId: 'f1', workspaceName: 'Generalprobe', deviceId: `${host.name}-admin` }) })
  if (founded.status !== 201) throw new Error(`founding failed: ${founded.status}`)
  const admin = { username: founded.body.username, password: founded.body.password }
  const db = new PouchDB(`${H}/db/stageboard-${band}`, { auth: admin, fetch: (i, o) => globalThis.fetch(i, o) })
  await db.put({ _id: 'profiles:f1', id: 'f1', name: 'Leitung', stageRoles: ['admin'] })
  await db.put({ _id: 'profiles:m2', id: 'm2', name: 'Gitarre', stageRoles: [] })
  const code = (await call(H, `/workspaces/${band}/access-code`, { method: 'POST', body: JSON.stringify({ adminUsername: admin.username, adminPassword: admin.password }) })).body?.code
  const joined = await call(H, `/workspaces/${band}/join/m2`, { method: 'POST', body: JSON.stringify({ code, deviceId: `${member.name}-${band}` }) })
  if (joined.status !== 201 && joined.status !== 200) throw new Error(`join failed: ${joined.status}`)
  const seed = (d, workspace, profileId, hostUrl, hostPin) => {
    const state = JSON.stringify({ state: { workspaces: [workspace], activeWorkspaceId: band }, version: 1 })
    const profile = JSON.stringify({ state: { byWorkspace: { [band]: profileId } }, version: 0 })
    const hostState = JSON.stringify({ state: { url: hostUrl }, version: 0 })
    return cdp(
      d,
      `(async()=>{localStorage.setItem('stageboard-workspaces',${JSON.stringify(state)});localStorage.setItem('stageboard-active-profile',${JSON.stringify(profile)});` +
        (hostUrl ? `localStorage.setItem('stageboard-host-url',${JSON.stringify(hostState)});` : '') +
        (hostPin ? `await window.Capacitor.Plugins.HostTrust.pin(${JSON.stringify(hostPin)});` : `localStorage.setItem('stageboard-android-host','on');`) +
        `location.reload();return 'seeded'})()`,
    )
  }
  console.log(seed(host, { id: band, name: 'Generalprobe', username: admin.username, password: admin.password, isAdmin: true, ownProfileId: 'f1' }, 'f1', null, null))
  console.log(seed(member, { id: band, name: 'Generalprobe', username: joined.body.username, password: joined.body.password, isAdmin: false, ownProfileId: 'm2' }, 'm2', H, { host: new URL(H).host, fingerprint: info.certFingerprint }))
  writeFileSync(`${OUT}/band.json`, JSON.stringify({ band, host: H, admin }, null, 1))
  console.log(`band ${band} on ${H}`)
}

const step = process.argv[2]
if (step === 'setup') await setup()
else console.log('usage: rehearsal.mjs setup [--host Fire] [--member Phone] [--out dir]')
