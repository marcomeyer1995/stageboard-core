// Starts the packaged desktop app once as the band's host and checks the basics (#780): the host answers, the window shows the bundled app
// (https://localhost) paired with this computer's own host, `--quit` stops both. Closing the window (it hides, the host stays) is not checked here: closing over the debugging port skips Electron's 'close' event.
// Usage: node scripts/smoke.mjs <executable> <output folder> [extra app arguments...]
// The app's data goes to a fresh folder inside the output folder (STAGEBOARD_DESKTOP_DATA), so a run never touches a real install.
// The window is reached over Chromium's debugging port, which works the same on Linux and Windows.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const [executableArg, outArg, ...extra] = process.argv.slice(2)
if (!executableArg || !outArg) throw new Error('usage: smoke.mjs <executable> <output folder> [args...]')
const executable = resolve(executableArg)
const out = resolve(outArg)
const data = join(out, 'data')
mkdirSync(data, { recursive: true })
// "This computer is the host" on - off is the default, where the app only pairs with a host elsewhere.
writeFileSync(join(data, 'desktop-settings.json'), JSON.stringify({ host: true }))
const PORT = 8443
const DEBUG_PORT = 9333
// The mDNS name keeps the run off a real band's stageboard.local.
const env = { ...process.env, STAGEBOARD_DESKTOP_DATA: data, APPIMAGE_EXTRACT_AND_RUN: '1', MDNS_HOSTNAME: 'stageboard-smoke.local', MDNS_INSTANCE: 'Smoke Test' }

const hostAnswers = () =>
  new Promise((done) => {
    const req = request({ host: '127.0.0.1', port: PORT, path: '/time', rejectUnauthorized: false, timeout: 3_000 }, (res) => {
      res.resume()
      done(res.statusCode === 200)
    })
    req.on('error', () => done(false))
    req.on('timeout', () => req.destroy())
    req.end()
  })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(what, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await what().catch(() => null)
    if (value) return value
    await wait(500)
  }
  return null
}
const report = []
const check = (name, ok, detail = '') => {
  report.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`)
  console.log(report.at(-1))
}

const started = Date.now()
const app = spawn(executable, [`--remote-debugging-port=${DEBUG_PORT}`, ...extra], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let appLog = ''
app.stdout.on('data', (b) => (appLog += b))
app.stderr.on('data', (b) => (appLog += b))
let exited = false
app.on('exit', () => (exited = true))

let browser = null
try {
  // Connected only once the window shows the app: attached earlier, Playwright does not always pick the page up.
  const appUrl = 'https://localhost/'
  const listed = await until(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
    return targets.some((t) => t.type === 'page' && t.url.startsWith(appUrl))
  }, 120_000)
  if (!listed) throw new Error('no window with the app')
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`)
  const page = await until(async () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().startsWith(appUrl)), 30_000)
  if (!page) throw new Error('no window with the app')
  await page.waitForFunction(() => document.body.innerText.trim().length > 20, undefined, { timeout: 60_000 })
  check('window shows the bundled app', true, `${Math.round((Date.now() - started) / 1000)} s, ${page.url()}`)
  // The app paired with this computer's host by itself: it keeps asking that host for the time.
  const paired = await until(() => page.evaluate((port) => performance.getEntriesByType('resource').some((e) => e.name.startsWith(`https://127.0.0.1:${port}/time`)), PORT), 30_000)
  check('the app paired with its own host', Boolean(paired))
  await page.screenshot({ path: join(out, 'window.png') })
  writeFileSync(join(out, 'window.txt'), await page.evaluate(() => document.body.innerText))
  check('host answers /time', await hostAnswers())

} catch (err) {
  check('run', false, String(err))
}
await browser?.close().catch(() => {})

spawn(executable, ['--quit', ...extra], { env, stdio: 'ignore' })
check('--quit ends the app', Boolean(await until(async () => exited, 30_000)))
check('quitting stops the host', Boolean(await until(async () => !(await hostAnswers()), 15_000)))
if (!exited) app.kill()
writeFileSync(join(out, 'app.log'), appLog)
writeFileSync(join(out, 'report.txt'), report.join('\n') + '\n')
process.exit(report.some((line) => line.startsWith('FAIL')) ? 1 : 0)
