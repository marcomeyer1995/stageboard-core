// ios-sim - the app in Mobile Safari on an iOS Simulator, driven over Appium (XCUITest).
//
// Runs in the "iOS Simulator" workflow (.github/workflows/ios-sim.yml) on a macOS runner; works the
// same on any Mac with Xcode, Appium and its xcuitest driver. Expects a Host on HOST_URL with a
// fresh, empty data folder (one band is founded) and Appium on APPIUM_URL.
//
// Env: UDID (booted simulator), DEVICE (label for the report), OUT (folder for screenshots and the
// report), HOST_URL (default https://localhost:4720), APPIUM_URL (default http://127.0.0.1:4723),
// FIXTURE_URL (an Ogg Opus file served with CORS, for the playback check; optional).
//
// No dependencies: speaks W3C WebDriver over node:http (no timeout - Appium's first session builds
// WebDriverAgent, 4-6 minutes on a fresh runner, longer than fetch's 300 s header timeout). Each step is recorded as passed or failed with
// its reason; one failed step does not stop the run, so one report shows everything at once.
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { request } from 'node:http'

const HOST_URL = process.env.HOST_URL ?? 'https://localhost:4720'
const APPIUM_URL = process.env.APPIUM_URL ?? 'http://127.0.0.1:4723'
const OUT = process.env.OUT ?? 'out'
const DEVICE = process.env.DEVICE ?? 'iOS Simulator'
const UDID = process.env.UDID
const FIXTURE_URL = process.env.FIXTURE_URL
const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf'
mkdirSync(OUT, { recursive: true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const steps = []
let shotNo = 0
let session = null
/** iOS's own sheets the run had to tap away (e.g. "Save Password?") - a finding in itself. */
const sheetsSeen = []

/** One WebDriver call against an absolute URL. */
async function raw(method, url, body) {
  const path = url.slice(APPIUM_URL.length)
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const response = await new Promise((resolve, reject) => {
    const req = request(url, { method, headers: { 'content-type': 'application/json', ...(payload ? { 'content-length': Buffer.byteLength(payload) } : {}) } }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text }))
    })
    req.on('error', reject)
    req.end(payload)
  })
  let json = {}
  try { json = JSON.parse(response.text) } catch { /* not JSON: reported by status below */ }
  if (!response.ok || json.value?.error) throw new Error(`${method} ${path}: ${json.value?.error ?? response.status} ${String(json.value?.message ?? '').split('\n')[0].slice(0, 300)}`)
  return json.value
}
/** One WebDriver call inside the current session. */
const wd = (method, path, body) => raw(method, `${APPIUM_URL}/session/${session}${path}`, body)
const exec = (script, ...args) => wd('POST', '/execute/sync', { script, args })
const execAsync = (script, ...args) => wd('POST', '/execute/async', { script, args })
const bodyText = () => exec('return document.body ? document.body.innerText : ""')

async function shot(name) {
  const file = `${String(++shotNo).padStart(2, '0')}-${name}.png`
  try {
    writeFileSync(join(OUT, file), Buffer.from(await wd('GET', '/screenshot'), 'base64'))
    return file
  } catch {
    return null
  }
}

/** Runs one step; records ok/failed, how long it took, an optional detail and a screenshot. */
async function step(name, fn, { screenshot = true } = {}) {
  const started = Date.now()
  let ok = true
  let detail = ''
  if (session) {
    const sheet = await dismissNativeSheets().catch(() => [])
    if (sheet.length) sheetsSeen.push(`before "${name}": ${sheet[0]}`)
  }
  try {
    detail = (await fn()) ?? ''
  } catch (error) {
    ok = false
    detail = error instanceof Error ? error.message : String(error)
  }
  const file = screenshot ? await shot(name.replace(/\W+/g, '-').toLowerCase()) : null
  steps.push({ name, ok, ms: Date.now() - started, detail: typeof detail === 'string' ? detail : JSON.stringify(detail), file })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} (${Date.now() - started} ms) ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 600))
  return ok
}

/** XPath literal for any text (handles quotes). */
const lit = (text) => (text.includes('"') ? `concat("${text.split('"').join('", \'"\', "')}")` : `"${text}"`)

/** Waits for a visible element matching the XPath; returns its WebDriver id. */
async function waitFor(xpath, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const found = await wd('POST', '/elements', { using: 'xpath', value: xpath }).catch(() => [])
    for (const element of found) {
      const shown = await wd('GET', `/element/${element[ELEMENT]}/displayed`).catch(() => false)
      if (shown) return element[ELEMENT]
    }
    if (Date.now() > until) throw new Error(`not found within ${timeoutMs} ms: ${xpath}`)
    await sleep(400)
  }
}
/** Lower-cases an XPath expression (labels are often upper-cased by CSS only, e.g. "MONITORING" is "Monitoring" in the DOM). */
// A button's name can also sit on what is inside it: an icon-only button (the phone's transport) is named by its icon's aria-label.
const lower = (expr) => `translate(${expr}, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")`
const button = (text, exact = true) => {
  const want = lit(text.toLowerCase())
  return exact
    ? `//*[(self::button or @role="button" or self::a)][${lower('normalize-space(.)')}=${want} or ${lower('@aria-label')}=${want} or .//*[${lower('@aria-label')}=${want}]]`
    : `//*[(self::button or @role="button" or self::a)][contains(${lower('normalize-space(.)')}, ${want}) or contains(${lower('@aria-label')}, ${want})]`
}
async function click(xpath, timeoutMs) {
  await wd('POST', `/element/${await waitFor(xpath, timeoutMs)}/click`, {})
  await sleep(700)
}
async function type(xpath, text) {
  const id = await waitFor(xpath)
  await wd('POST', `/element/${id}/clear`, {}).catch(() => {})
  await wd('POST', `/element/${id}/value`, { text })
}
async function waitText(text, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs
  while (!(await bodyText()).includes(text)) {
    if (Date.now() > until) throw new Error(`text "${text}" did not appear within ${timeoutMs} ms`)
    await sleep(500)
  }
}
/** Collects uncaught errors from here on (the page cannot be instrumented before it loads over WebDriver). */
const installErrorTrap = () =>
  exec(`if (!window.__sbErrors) { window.__sbErrors = [];
    addEventListener('error', (e) => window.__sbErrors.push('error: ' + e.message + ' @ ' + (e.filename || '') + ':' + (e.lineno || '')));
    addEventListener('unhandledrejection', (e) => window.__sbErrors.push('unhandledrejection: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)));
  } return true`)
/**
 * Taps away iOS's own sheets over Safari (e.g. "Save Password?" after a PIN field) - native UI, not
 * the page, so it needs the NATIVE_APP context. Returns what it dismissed, for the report.
 */
async function dismissNativeSheets() {
  const dismissed = []
  const web = await wd('GET', '/context').catch(() => null)
  try {
    await wd('POST', '/context', { name: 'NATIVE_APP' })
    for (const label of ['Not Now', 'Never for This Website']) {
      const found = await wd('POST', '/elements', { using: 'accessibility id', value: label }).catch(() => [])
      if (found.length) {
        // Which sheet it is: its texts (alerts and sheets) and a screenshot before tapping it away.
        const texts = []
        const nodes = await wd('POST', '/elements', {
          using: 'xpath',
          value: '//XCUIElementTypeAlert//XCUIElementTypeStaticText | //XCUIElementTypeSheet//XCUIElementTypeStaticText',
        }).catch(() => [])
        for (const n of nodes.slice(0, 4)) texts.push(await wd('GET', `/element/${n[ELEMENT]}/attribute/label`).catch(() => ''))
        const file = await shot(`sheet-${label.replace(/\W+/g, '-').toLowerCase()}`)
        await wd('POST', `/element/${found[0][ELEMENT]}/click`, {})
        dismissed.push(`${label} (${texts.filter(Boolean).join(' / ') || 'no sheet text'}${file ? `, ${file}` : ''})`)
        await sleep(800)
        break
      }
    }
  } finally {
    if (web) await wd('POST', '/context', { name: web }).catch(() => {})
  }
  return dismissed
}
const openDrawer = () => click(`//button[@aria-label="Open menu"]`)

const FEATURES = `
  const a = document.createElement('audio');
  const r = {
    userAgent: navigator.userAgent,
    secureContext: isSecureContext,
    webMIDI: typeof navigator.requestMIDIAccess === 'function',
    AudioContext: typeof AudioContext === 'function',
    webkitAudioContext: typeof window.webkitAudioContext === 'function',
    AudioWorklet: typeof AudioWorkletNode === 'function',
    getOutputTimestamp: typeof AudioContext === 'function' && 'getOutputTimestamp' in AudioContext.prototype,
    WebAssembly: typeof WebAssembly === 'object',
    Worker: typeof Worker === 'function',
    SharedArrayBuffer: typeof SharedArrayBuffer === 'function',
    indexedDB: !!window.indexedDB,
    randomUUID: !!(crypto && crypto.randomUUID),
    serviceWorker: 'serviceWorker' in navigator,
    wakeLock: 'wakeLock' in navigator,
    storagePersist: !!(navigator.storage && navigator.storage.persist),
    OffscreenCanvas: typeof OffscreenCanvas === 'function',
    BroadcastChannel: typeof BroadcastChannel === 'function',
    vibrate: typeof navigator.vibrate === 'function',
    canPlayOggOpus: a.canPlayType('audio/ogg; codecs=opus'),
    canPlayWebmOpus: a.canPlayType('audio/webm; codecs=opus'),
    canPlayMp4Opus: a.canPlayType('audio/mp4; codecs=opus'),
    AudioDecoder: typeof window.AudioDecoder === 'function',
    AudioEncoder: typeof window.AudioEncoder === 'function',
  };
  const done = arguments[arguments.length - 1];
  const checks = [];
  if (r.AudioDecoder) checks.push(AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 }).then((s) => { r.webcodecsOpusDecode = s.supported }, (e) => { r.webcodecsOpusDecode = String(e) }));
  if (r.AudioEncoder) checks.push(AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }).then((s) => { r.webcodecsOpusEncode = s.supported }, (e) => { r.webcodecsOpusEncode = String(e) }));
  Promise.all(checks).then(() => done(r));
`

/** Decodes the Ogg Opus fixture with Web Audio and loads it into an <audio> element - the two ways the app plays tracks. */
const OPUS_CHECK = `
  const url = arguments[0]; const done = arguments[arguments.length - 1]; const r = {};
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  fetch(url).then((res) => res.arrayBuffer()).then(async (bytes) => {
    r.bytes = bytes.byteLength;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    try { const buf = await withTimeout(ctx.decodeAudioData(bytes.slice(0)), 10000); r.decodeAudioData = 'ok ' + buf.duration.toFixed(2) + ' s, ' + buf.numberOfChannels + ' ch, ' + buf.sampleRate + ' Hz'; }
    catch (e) { r.decodeAudioData = 'failed: ' + (e && (e.name + ' ' + e.message)); }
    ctx.close();
    const el = new Audio(); el.preload = 'auto';
    el.src = URL.createObjectURL(new Blob([bytes], { type: 'audio/ogg; codecs=opus' }));
    r.audioElement = await withTimeout(new Promise((ok) => { el.onloadedmetadata = () => ok('ok ' + el.duration.toFixed(2) + ' s'); el.onerror = () => ok('failed: media error ' + (el.error && el.error.code)); el.load(); }), 10000).catch((e) => 'failed: ' + e.message);
    done(r);
  }).catch((e) => done({ error: String(e) }));
`

async function main() {
  const caps = {
    platformName: 'iOS',
    browserName: 'Safari',
    'appium:automationName': 'XCUITest',
    'appium:udid': UDID,
    'appium:newCommandTimeout': 900,
    'appium:simulatorStartupTimeout': 900000,
    // Give Safari's page time to show up in the remote debugger (a fresh simulator is slow).
    'appium:webviewConnectTimeout': 60000,
    'appium:wdaLaunchTimeout': 900000,
    'appium:wdaConnectionTimeout': 900000,
    'appium:safariIgnoreFraudWarning': true,
    'appium:showSafariConsoleLog': true,
    'appium:safariLogAllCommunication': false,
  }
  await step('Start Safari over Appium', async () => {
    // Safari's page sometimes never shows up in the remote debugger on a freshly booted simulator
    // (seen on the second device of a run); a second attempt has always found it.
    let lastError
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const value = await raw('POST', `${APPIUM_URL}/session`, { capabilities: { alwaysMatch: caps } })
        session = value.sessionId
        return `session ${session}` + (attempt > 1 ? ` (attempt ${attempt}; first: ${String(lastError).slice(0, 120)})` : '')
      } catch (error) {
        lastError = error instanceof Error ? error.message : error
        await sleep(10000)
      }
    }
    throw new Error(String(lastError))
  }, { screenshot: false })
  if (!session) return

  let code = ''
  await step('Open the app', async () => {
    await wd('POST', '/url', { url: `${HOST_URL}/` })
    await waitText('Join band', 30000)
    await installErrorTrap()
    return (await bodyText()).split('\n').filter(Boolean).slice(0, 2).join(' / ')
  })
  await step('Browser features', () => execAsync(FEATURES), { screenshot: false })

  await step('Found a band', async () => {
    await click(button('Found a new band'))
    await type('(//input)[1]', 'iOS Simulator band')
    await click(button('OK'))
    await type('//input[@placeholder="Your name"]', 'Tester')
    await type('//input[@inputmode="numeric"]', '1234')
    await shot('pin-typed')
    const started = Date.now()
    await click(button('Next'))
    await waitText('Who is in', 90000)
    const founded = Date.now() - started
    await click(button('Next'))
    await waitText('Save the code', 30000)
    for (let i = 0; i < 30 && (await bodyText()).includes('Loading code'); i++) await sleep(500)
    code = ((await bodyText()).match(/\b(\d{8})\b/) ?? [])[1] ?? ''
    await click(button('Done'))
    await waitFor(button('Take over as master'), 30000)
    return `founding took ${founded} ms, band code ${code ? 'shown' : 'NOT shown'}`
  })
  await step('Dashboard after founding', async () => (await bodyText()).split('\n').filter(Boolean).slice(0, 8).join(' / '))

  await step('Reload: the band is still there', async () => {
    await wd('POST', '/refresh', {})
    await waitFor(button('Take over as master'), 30000)
    await installErrorTrap()
    return 'dashboard back after reload'
  })

  await step('Gig: take over as master, Play, Stop', async () => {
    await click(button('Take over as master'))
    await click(button('MONITORING'))
    await click(button('PLAY'))
    // The clock is the proof on every size: the phone's status bar shows the state as an icon only, no "PLAYING".
    const clock = async () => ((await bodyText()).match(/\b(\d+:\d\d)\b/) ?? [])[1] ?? ''
    await sleep(4000)
    const playing = await clock()
    if (!playing || playing === '0:00') throw new Error(`clock did not run after Play: ${playing || 'no clock'}`)
    await shot('playing')
    await click(button('STOP'))
    await sleep(1500)
    const stopA = await clock()
    await sleep(2000)
    const stopB = await clock()
    return `clock 4 s after Play: ${playing}; after Stop: ${stopA === stopB ? `stands at ${stopB}` : `STILL RUNNING ${stopA} → ${stopB}`}`
  })

  await step('Open System', async () => {
    await openDrawer()
    await click(`//*[(self::a or self::button)][normalize-space(.)="System"]`)
    await waitFor(button('Diagnostics'), 15000)
    return 'ok'
  })
  for (const tab of ['This device', 'Band', 'Stage', 'Tablets & phones', 'Rig check', 'Host', 'Add-ons', 'Diagnostics']) {
    await step(`System > ${tab}`, async () => {
      await click(button(tab))
      await sleep(1500)
      const overflow = await exec('return document.documentElement.scrollWidth > innerWidth + 1 ? "page wider than screen: " + document.documentElement.scrollWidth + " > " + innerWidth : "fits"')
      return overflow
    })
  }

  await step('Library > song > Timeline', async () => {
    await openDrawer()
    await click(`//*[(self::a or self::button)][normalize-space(.)="Library"]`)
    await click(`//*[starts-with(normalize-space(.), "Songs")][self::button or @role="tab" or @role="button"]`)
    await click(`(//*[normalize-space(text())="Sweet Caroline"])[1]/ancestor-or-self::*[self::button or @role="button" or self::a or self::li][1]`)
    await click(button('Edit'))
    await click(button('Timeline'))
    await sleep(3000)
    await click(button('Play'))
    await sleep(3000)
    const time = ((await bodyText()).match(/\b(\d:\d\d\.\d)\b/) ?? [])[1]
    await click(button('Play', false)).catch(() => {})
    return `timeline clock after 3 s: ${time}`
  })

  if (FIXTURE_URL) await step('Ogg Opus playback (Web Audio + <audio>)', () => execAsync(OPUS_CHECK, FIXTURE_URL), { screenshot: false })

  await step('iOS system sheets over the app', async () => {
    if (sheetsSeen.length) throw new Error(sheetsSeen.join('; '))
    return 'none'
  }, { screenshot: false })
  await step('Uncaught errors in the page', async () => {
    const errors = (await exec('return window.__sbErrors || []')) ?? []
    if (errors.length) throw new Error(errors.slice(0, 10).join(' | '))
    return 'none'
  }, { screenshot: false })
  await step('Safari console (errors and warnings)', async () => {
    const entries = await wd('POST', '/se/log', { type: 'safariConsole' }).catch(() => [])
    const bad = entries.filter((e) => /error|warn/i.test(e.level ?? '') || /error/i.test(JSON.stringify(e.message ?? '')))
    writeFileSync(join(OUT, 'safari-console.json'), JSON.stringify(entries, null, 1))
    return `${entries.length} entries, ${bad.length} errors/warnings (safari-console.json)` + (bad.length ? ': ' + bad.slice(0, 5).map((e) => JSON.stringify(e.message).slice(0, 200)).join(' | ') : '')
  }, { screenshot: false })

  await raw('DELETE', `${APPIUM_URL}/session/${session}`).catch(() => {})
}

await main().catch((error) => steps.push({ name: 'run', ok: false, ms: 0, detail: String(error) }))

const failed = steps.filter((s) => !s.ok).length
const lines = [
  `## ${DEVICE}: ${steps.length - failed} of ${steps.length} steps passed`,
  '',
  '| | Step | ms | Detail |',
  '|---|---|---|---|',
  ...steps.map((s) => `| ${s.ok ? '✅' : '❌'} | ${s.name} | ${s.ms} | ${String(s.detail).replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 900)} |`),
  '',
]
writeFileSync(join(OUT, 'report.md'), lines.join('\n'))
writeFileSync(join(OUT, 'report.json'), JSON.stringify({ device: DEVICE, steps }, null, 1))
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n')
console.log(lines.join('\n'))
// Findings are the result, not a broken run: the job only fails when Safari could not be driven at all.
process.exit(steps[0]?.ok ? 0 : 1)
