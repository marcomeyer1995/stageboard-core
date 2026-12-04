// Starts the packaged desktop app once and checks the basics (#780): the host answers, the window shows the app from it, closing the window
// keeps the host, quitting stops it. Usage: node scripts/smoke.mjs <executable> <output folder> [extra app arguments...]
// The app's data goes to a fresh folder inside the output folder, so a run never touches a real install.
import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'

const [executable, outArg, ...extra] = process.argv.slice(2)
if (!executable || !outArg) throw new Error('usage: smoke.mjs <executable> <output folder> [args...]')
const out = resolve(outArg)
const data = join(out, 'data')
mkdirSync(data, { recursive: true })
const PORT = 8443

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
const report = []
const check = (name, ok, detail = '') => {
  report.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`)
  console.log(report.at(-1))
}

const started = Date.now()
// Its own data folder (STAGEBOARD_DESKTOP_DATA); the mDNS name keeps the run off a real band's stageboard.local.
const app = await _electron.launch({
  executablePath: resolve(executable),
  args: extra,
  env: { ...process.env, STAGEBOARD_DESKTOP_DATA: data, APPIMAGE_EXTRACT_AND_RUN: '1', MDNS_HOSTNAME: 'stageboard-smoke.local', MDNS_INSTANCE: 'StageBoard Smoke Test' },
  timeout: 120_000,
})
try {
  const win = await app.firstWindow({ timeout: 120_000 })
  await win.waitForURL(new RegExp(`127\\.0\\.0\\.1:${PORT}`), { timeout: 120_000 })
  await win.waitForFunction(() => document.body.innerText.trim().length > 20, undefined, { timeout: 60_000 })
  check('window shows the app from its own host', true, `${Math.round((Date.now() - started) / 1000)} s, ${win.url()}`)
  await win.screenshot({ path: join(out, 'window.png') })
  writeFileSync(join(out, 'window.txt'), await win.evaluate(() => document.body.innerText))
  check('host answers /time', await hostAnswers())

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
  await wait(2_000)
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
  check('closing the window hides it', visible.length === 1 && visible[0] === false, JSON.stringify(visible))
  check('host keeps running with the window closed', await hostAnswers())

  await app.evaluate(({ app }) => app.quit())
} catch (err) {
  check('run', false, String(err))
  await app.close().catch(() => {})
}
let down = false
for (let i = 0; i < 20 && !down; i++) {
  await wait(500)
  down = !(await hostAnswers())
}
check('quitting stops the host', down)
writeFileSync(join(out, 'report.txt'), report.join('\n') + '\n')
process.exit(report.some((line) => line.startsWith('FAIL')) ? 1 : 0)
