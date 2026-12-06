// Renders every raster app icon from the one logo (#783): the PWA icons in stage-pwa/public, the desktop app's icon and the
// Android launcher PNGs (API 24-25; API 26+ uses the vector adaptive icon in res/drawable*).
// Run after changing the logo: node tools/icons/render-icons.mjs  (uses the preinstalled Playwright/Chromium)
import { createRequire } from 'node:module'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright')
const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const pwa = join(root, 'packages/stage-pwa')

/**
 * The logo (viewBox 0 0 100 100): a rounded S drawn as one line through connected nodes - the band's devices -
 * that runs out into a waveform, with the host in the middle as a play button (the triangle is cut out, so the
 * background shows through - so the line stops at the host instead of running through it).
 */
export const LOGO = {
  line: 'M72 24 H40 a13 13 0 0 0 0 26 M60 50 a13 13 0 0 1 0 26',
  wave: { x0: 34, x1: 56, y: 76, heights: [5, 11, 7, 13, 9, 5], width: 3.2 },
  nodes: [[72, 24], [27, 37], [73, 63], [28, 76]],
  host: 'M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z M46.3 43.8 L56.8 50 L46.3 56.2 Z',
}
const COLOURS = {
  release: { from: '#F59E0B', to: '#DB2777', ink: '#0B0B0F', diagonal: true },
  dev: { from: '#2DD4BF', to: '#0E7490', ink: '#0B0B0F', diagonal: false },
}

export function waveBars() {
  const { x0, x1, y, heights } = LOGO.wave
  const step = (x1 - x0) / (heights.length - 1)
  return heights.map((h, i) => `M${+(x0 + i * step).toFixed(2)} ${y - h / 2} v${h}`).join(' ')
}

/** The mark alone, scaled around the centre (scale 1 = the drawing as designed). */
function mark(ink, scale = 1) {
  const t = `translate(50 50) scale(${scale}) translate(-50 -50)`
  return `<g transform="${t}"><path d="${LOGO.line}" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>` +
    `<path d="${waveBars()}" stroke="${ink}" stroke-width="${LOGO.wave.width}" stroke-linecap="round"/>` +
    LOGO.nodes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="${ink}"/>`).join('') +
    `<path d="M35 50 a15 15 0 1 0 30 0 a15 15 0 1 0 -30 0 Z M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z" fill="${ink}" fill-rule="evenodd" opacity=".22"/><path d="${LOGO.host}" fill="${ink}" fill-rule="evenodd"/></g>`
}

/** shape: 'square' (full bleed), 'rounded' (app tile, transparent corners) or 'circle'. */
function svg({ from, to, ink, diagonal }, shape, scale) {
  const clip = shape === 'circle' ? '<circle cx="50" cy="50" r="50"/>' : shape === 'rounded' ? '<rect width="100" height="100" rx="22"/>' : '<rect width="100" height="100"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="${diagonal ? 1 : 0}" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><clipPath id="c">${clip}</clipPath></defs>` +
    `<g clip-path="url(#c)"><rect width="100" height="100" fill="url(#g)"/>${mark(ink, scale)}</g></svg>`
}

const outputs = [
  // PWA: "any" icons are the rounded tile; maskable keeps the mark inside the 80 % safe circle; iOS rounds itself.
  { file: join(pwa, 'public/icon-192.png'), size: 192, colours: 'release', shape: 'rounded', scale: 1 },
  { file: join(pwa, 'public/icon-512.png'), size: 512, colours: 'release', shape: 'rounded', scale: 1 },
  { file: join(pwa, 'public/icon-maskable-512.png'), size: 512, colours: 'release', shape: 'square', scale: 0.82 },
  { file: join(pwa, 'public/apple-touch-icon.png'), size: 180, colours: 'release', shape: 'square', scale: 0.9 },
  // The desktop app (#780): window, taskbar, Dock and tray; electron-builder makes the Windows .ico and the Mac .icns from it.
  { file: join(root, 'packages/desktop/icon.png'), size: 1024, colours: 'release', shape: 'rounded', scale: 1 },
]
const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }
for (const [variant, dir] of [['release', 'main'], ['dev', 'debug']]) {
  for (const [density, size] of Object.entries(densities)) {
    const res = join(pwa, `android/app/src/${dir}/res/mipmap-${density}`)
    outputs.push({ file: join(res, 'ic_launcher.png'), size, colours: variant, shape: 'rounded', scale: 0.9 })
    outputs.push({ file: join(res, 'ic_launcher_round.png'), size, colours: variant, shape: 'circle', scale: 0.82 })
  }
}

writeFileSync(join(pwa, 'public/logo.svg'), svg(COLOURS.release, 'rounded', 1) + '\n')

const browser = await chromium.launch()
const page = await browser.newPage()
for (const out of outputs) {
  await page.setViewportSize({ width: out.size, height: out.size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(COLOURS[out.colours], out.shape, out.scale).replace('<svg ', `<svg width="${out.size}" height="${out.size}" `)}</body></html>`)
  mkdirSync(dirname(out.file), { recursive: true })
  writeFileSync(out.file, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: out.size, height: out.size } }))
  console.log(out.file.replace(root + '/', ''), out.size)
}
await browser.close()
