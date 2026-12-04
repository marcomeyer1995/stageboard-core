#!/usr/bin/env node
// "Mein Monitor-Mix" end to end (architecture review point 2, docs/32 §4b): a browser with the app, a laptop host, the CQ-18T add-on and the
// emulated desk - both ways. The desk (packages/node-host/src/testTools/cq18tDesk.py, the CQ-18T emulator from ~/Device Emulators) is plugged into the
// host; the band's stage map routes the desk's Aux 2 through an in-ear sender and beltpack to the founder; the widget shows the inputs of that mix
// with their sources' names and the desk's own levels.
//
//   NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/session.mjs --host https://127.0.0.1:8446 --found-only creds.json   # prints the band id
//   (restart the test host with STAGEBOARD_WORKSPACE=<band>, or its state file naming it)
//   node tools/phone-check/phone-check.mjs start                                                                          # headless Chrome, 9400
//   NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/monitor-mix.mjs --host https://127.0.0.1:8446 --band <band> --creds creds.json
//
// PASS/FAIL per check, exit 1 on any FAIL. Run it on a test host only: it writes into the band (a desk, a stage map, a dashboard). No PIN is typed -
// the browser uses the founder's login the host handed out.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import PouchDB from 'pouchdb-core'
import HttpAdapter from 'pouchdb-adapter-http'
import { BUILTIN_MODELS, equipmentFrom } from 'shared-types'
import { connectPage, evaluate, within } from '../lib/cdp.mjs'

PouchDB.plugin(HttpAdapter)
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1] : fallback
}
const host = arg('host', 'https://127.0.0.1:8446').replace(/\/$/, '')
const band = arg('band', '')
const creds = JSON.parse(readFileSync(arg('creds', 'creds.json'), 'utf8'))
const cdpPort = Number(arg('cdp', '9400'))
const repo = fileURLToPath(new URL('../../', import.meta.url))
const PYTHON = `${process.env.HOME}/Device Emulators/Allen Heath CQ18T Emulator/.venv/bin/python3`
const DESK_PORT = 'CQ-18T Monitor-Mix Test'

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  - ${detail}` : ''}`)
  if (!ok) failed++
  return ok
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (test, ms = 8000) => {
  for (let waited = 0; waited < ms; waited += 100) {
    if (await test()) return true
    await sleep(100)
  }
  return false
}
const call = async (path) => (await fetch(`${host}${path}`)).json()

if (!band || !existsSync(PYTHON)) {
  console.log(!band ? 'usage: --band <id> --creds <file> (see the header)' : `the CQ-18T emulator is not installed (${PYTHON})`)
  process.exit(2)
}
if (!check('the host serves this band', (await call('/host/active-workspace')).activeWorkspaceId === band, 'start the test host with this band active')) process.exit(1)
const hostId = (await call('/time')).hostId

// ---- the desk, plugged into this host --------------------------------------------------------------------------------------------------------------
const desk = spawn(PYTHON, [`${repo}packages/node-host/src/testTools/cq18tDesk.py`, DESK_PORT], { stdio: ['pipe', 'pipe', 'inherit'] })
const deskLines = []
createInterface({ input: desk.stdout }).on('line', (line) => deskLines.push(line))
const deskSays = async (prefix) => {
  await until(() => deskLines.some((l) => l.startsWith(prefix)), 5000)
  const at = deskLines.findIndex((l) => l.startsWith(prefix))
  return at < 0 ? null : deskLines.splice(at, 1)[0]
}
const touchDesk = async (command) => (desk.stdin.write(`${command}\n`), deskSays('OK'))
const deskLevel = async (msb, lsb) => (desk.stdin.write(`get-level ${msb} ${lsb}\n`), Number((await deskSays('LEVEL'))?.split(' ')[1]))
process.on('exit', () => desk.kill())
check('the emulated desk is up', (await deskSays('READY')) !== null)
await sleep(300)
const { createNativeMidi } = await import(`${repo}packages/node-host/dist/nativeMidi.js`)
const port = (createNativeMidi().outputs() ?? []).find((name) => name.includes(DESK_PORT))
if (!check('the host machine sees the desk\'s MIDI port', Boolean(port), port ?? 'not found')) process.exit(1)

// ---- the band: the desk on this host, a stage map, a dashboard -----------------------------------------------------------------------------------------
const db = new PouchDB(`${host}/db/stageboard-${band}`, { auth: { username: creds.username, password: creds.password }, fetch: (i, o) => globalThis.fetch(i, o) })
const put = async (doc) => {
  const old = await db.get(doc._id).catch(() => null)
  return db.put(old ? { ...doc, _rev: old._rev } : doc)
}
const model = (id) => BUILTIN_MODELS.find((m) => m.id === id)
const manifest = JSON.parse(readFileSync(`${repo}addons/cq18t-mixer/manifest.json`, 'utf8'))
const founder = arg('founder', 'founder')
await put({ _id: `profiles:${founder}`, id: founder, name: 'Monitor-Mix-Test', stageRoles: [] })
await put({ _id: 'plugins:cq18t-mixer', ...manifest, enabled: true, installedAt: Date.now() })
await put({ _id: 'logical-devices:mm-desk', id: 'mm-desk', name: 'CQ-18T', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: hostId })
await put({ _id: `device-transport-config:${hostId}:mm-desk`, id: `${hostId}:mm-desk`, deviceId: hostId, logicalDeviceId: 'mm-desk', transportId: 'usb-midi', values: { midiOutputId: port, midiChannel: '1' } })
const equipment = [
  equipmentFrom(model('mixer'), 'mm-mixer', 'CQ-18T'),
  equipmentFrom(model('iem-sender'), 'mm-tx', 'In-Ear-Sender'),
  equipmentFrom(model('iem-receiver'), 'mm-rx', 'Beltpack'),
  equipmentFrom(model('person'), 'mm-me', 'Ich', { listener: { kind: 'profile', profileId: founder } }),
  equipmentFrom(model('microphone'), 'mm-mic', 'Gesang'),
  equipmentFrom(model('instrument'), 'mm-git', 'Gitarre'),
  equipmentFrom(model('instrument'), 'mm-keys', 'Keys'),
]
for (const e of equipment) await put({ _id: `stage-equipment:${e.id}`, ...e })
const link = (id, from, to) => ({ id, from: { equipmentId: from[0], portId: from[1], ...(from[2] ? { channel: from[2] } : {}) }, to: { equipmentId: to[0], portId: to[1], ...(to[2] ? { channel: to[2] } : {}) }, signals: ['audio'] })
await put({
  _id: 'stage-setups:standard',
  id: 'standard',
  name: 'Standard',
  positions: Object.fromEntries(equipment.map((e, i) => [e.id, { x: 100 + i * 150, y: 200 }])),
  links: [
    link('mm1', ['mm-mixer', 'aux', 2], ['mm-tx', 'in', 1]),
    link('mm2', ['mm-tx', 'out'], ['mm-rx', 'in']),
    link('mm3', ['mm-rx', 'phones'], ['mm-me', 'ears']),
    link('mm4', ['mm-mic', 'out'], ['mm-mixer', 'in', 1]),
    link('mm5', ['mm-git', 'out'], ['mm-mixer', 'in', 3]),
    link('mm6', ['mm-keys', 'out'], ['mm-mixer', 'in', 5]),
  ],
  routing: {},
})
const tile = { i: 'mm-iem', x: 0, y: 0, w: 12, h: 10, minW: 3, minH: 5 }
await put({ _id: 'dashboards:mm-monitor', id: 'mm-monitor', name: 'Monitor', order: 0, widgets: [{ i: 'mm-iem', type: 'iem-more-me', frameless: false }], layouts: { sm: [tile], md: [tile], lg: [tile], xl: [tile] } })

// ---- the host listens to the desk: the whole state arrives ----------------------------------------------------------------------------------------------
const state = new Map()
const stream = await fetch(`${host}/workspaces/${encodeURIComponent(band)}/device-state/stream`, { headers: { Authorization: `Basic ${Buffer.from(`${creds.username}:${creds.password}`).toString('base64')}` } })
;(async () => {
  let rest = ''
  for await (const chunk of stream.body) {
    rest += Buffer.from(chunk).toString('utf8')
    const lines = rest.split('\n')
    rest = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const event = JSON.parse(line.slice(5))
      if (event.device === 'mm-desk') state.set(event.key, event.value)
    }
  }
})().catch(() => undefined)
check('the host asks the desk for its whole state when it appears: 129 levels and mutes', await until(() => state.size >= 129, 15000), `${state.size} values`)

// ---- the browser -----------------------------------------------------------------------------------------------------------------------------------------
const page = await connectPage(cdpPort)
const run = (expression, ms = 20000) => within(ms, evaluate(page, expression))
await page.call('Page.navigate', { url: `${host}/` })
await sleep(3000)
const workspaces = { state: { workspaces: [{ id: band, name: 'Monitor-Mix-Test', username: creds.username, password: creds.password, ownProfileId: founder, isAdmin: true }], activeWorkspaceId: band }, version: 1 }
await run(`localStorage.setItem('stageboard-workspaces', ${JSON.stringify(JSON.stringify(workspaces))}); localStorage.setItem('stageboard-active-profile', ${JSON.stringify(JSON.stringify({ state: { byWorkspace: { [band]: founder } }, version: 0 }))}); location.reload(); true`)
await sleep(6000)
await run(`(() => { const tab = [...document.querySelectorAll('button, a, [role=tab]')].find((b) => /^monitor$/i.test(b.textContent.trim())); tab?.click(); return Boolean(tab) })()`)
const faders = () => run(`[...document.querySelectorAll('input[type=range]')].map((r) => [r.getAttribute('aria-label'), Number(r.value)])`)
await until(async () => (await faders()).length === 3, 10000)
const shown = await faders()
check('the widget shows the inputs of my mix, named after their sources', JSON.stringify(shown.map(([name]) => name)) === '["Gesang","Gitarre","Keys"]', JSON.stringify(shown))
check('it names my mix and the desk', await run(`document.body.innerText.includes('Aux 2 · CQ-18T')`))
check('the faders show the desk\'s own levels', shown.every(([, value], i) => value === Math.max(-60, state.get(`level.${[1, 3, 5][i]}.2`))), JSON.stringify(shown.map(([, v]) => v)))
const wide = await run(`[...document.querySelectorAll('input[type=range]')].every((r) => r.getBoundingClientRect().width >= 48)`)
check('every fader is at least 48 px wide to touch (docs/15)', wide)

// Desk -> browser: someone moves Gitarre (Ip3) on Aux 2 to -10 dB on the desk (address 0x40/0x5D, taper 0x1F00).
await touchDesk(`level ${0x40} ${0x5d} ${0x1f00}`)
check('a fader moved on the desk moves the widget\'s fader', await until(async () => (await faders())[1]?.[1] === -10), JSON.stringify(await faders()))

// Browser -> desk: Keys (Ip5) on Aux 2 to -6 dB in the widget (address 0x40/0x75, taper 0x2580).
await run(`(() => { const r = [...document.querySelectorAll('input[type=range]')].find((x) => x.getAttribute('aria-label') === 'Keys'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, '-6'); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); return true })()`)
check('a fader moved in the widget sets the desk', await until(async () => (await deskLevel(0x40, 0x75)) === 0x2580, 5000))
check('and every device of the band hears it', await until(() => state.get('level.5.2') === -6, 5000), `state ${state.get('level.5.2')}`)
check('no error shown', !(await run(`Boolean(document.querySelector('.text-danger'))`)))

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
desk.kill()
process.exit(failed === 0 ? 0 : 1)
