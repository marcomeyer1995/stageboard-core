// Writes every app icon and the Android splash logo from the one drawing (#783),
// packages/stage-pwa/src/lib/logoDrawing.ts:
//  - PWA: public/logo.svg, icon-192/512, icon-maskable-512, apple-touch-icon (PNG via Chromium)
//  - the desktop app's icon (packages/desktop/icon.png, #780)
//  - Android, release (main) and dev app (debug): the adaptive launcher icon as vectors, the
//    launcher PNGs for API 24-25; the splash tile (release colours, both apps), and the start
//    animation as an animated vector plus the name (shown by MainActivity over the WebView).
// Run after changing the logo: node tools/icons/render-icons.mjs
// (Node 24 reads the .ts directly; Playwright is the preinstalled one, or set PLAYWRIGHT_PATH.)
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOGO_DRAWING as L, START_ANIMATION as A, WORDMARK } from '../../packages/stage-pwa/src/lib/logoDrawing.ts'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const pwa = join(root, 'packages/stage-pwa')
const res = (sourceSet, dir) => join(pwa, `android/app/src/${sourceSet}/res/${dir}`)

/** The dev app (StageBoard Dev) is teal, so it is told apart from the release app on the home screen. */
const VARIANTS = {
  release: { sourceSet: 'main', ...L.colours, diagonal: true },
  dev: { sourceSet: 'debug', from: '#2DD4BF', to: '#0E7490', diagonal: false },
}

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  console.log(file.replace(root + '/', ''))
}

// --- SVG (PWA, and the source of the PNGs) ---

/** The mark alone, scaled around the centre (scale 1 = the drawing as designed). */
function svgMark(scale) {
  const nodes = L.nodes.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${L.nodeRadius}" fill="${L.ink}"/>`).join('')
  return `<g transform="translate(50 50) scale(${scale}) translate(-50 -50)">` +
    `<path d="${L.line}" fill="none" stroke="${L.ink}" stroke-width="${L.lineWidth}" stroke-linecap="round"/>` +
    `<path d="${L.wave}" stroke="${L.ink}" stroke-width="${L.waveWidth}" stroke-linecap="round"/>${nodes}` +
    `<path d="${L.halo}" fill="${L.ink}" fill-rule="evenodd" opacity=".22"/><path d="${L.host}" fill="${L.ink}" fill-rule="evenodd"/></g>`
}

/** shape: 'square' (full bleed), 'rounded' (app tile, transparent corners) or 'circle'. */
function svg(variant, shape, scale) {
  const { from, to, diagonal } = VARIANTS[variant]
  const clip = shape === 'circle' ? '<circle cx="50" cy="50" r="50"/>' : shape === 'rounded' ? '<rect width="100" height="100" rx="22"/>' : '<rect width="100" height="100"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="${diagonal ? 1 : 0}" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><clipPath id="c">${clip}</clipPath></defs>` +
    `<g clip-path="url(#c)"><rect width="100" height="100" fill="url(#g)"/>${svgMark(scale)}</g></svg>`
}

// --- Android vector drawables ---

const xmlPath = (d) => d.replace(/(\d) (?=-?\d)/g, '$1,')
const circle = ([x, y], r) => `M${x - r},${y} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0 Z`

/** The mark as vector paths, inside a group that places the 100-unit drawing. */
function vectorMark(indent, scale, translate) {
  const i = indent
  return `${i}<group android:scaleX="${scale}" android:scaleY="${scale}" android:translateX="${translate}" android:translateY="${translate}">
${i}    <path android:pathData="${xmlPath(L.line)}" android:strokeColor="${L.ink}" android:strokeWidth="${L.lineWidth}" android:strokeLineCap="round" />
${i}    <path android:pathData="${xmlPath(L.wave)}" android:strokeColor="${L.ink}" android:strokeWidth="${L.waveWidth}" android:strokeLineCap="round" />
${i}    <path android:fillColor="${L.ink}" android:pathData="${L.nodes.map((n) => circle(n, L.nodeRadius)).join(' ')}" />
${i}    <path android:fillColor="${L.ink}" android:fillAlpha="0.22" android:fillType="evenOdd" android:pathData="${xmlPath(L.halo)}" />
${i}    <path android:fillColor="${L.ink}" android:fillType="evenOdd" android:pathData="${xmlPath(L.host)}" />
${i}</group>`
}

function gradient(indent, { from, to, diagonal }, x0, y0, x1, y1) {
  const i = indent
  const [ex, ey] = diagonal ? [x1, y1] : [(x0 + x1) / 2, y1]
  const sx = diagonal ? x0 : (x0 + x1) / 2
  return `${i}<aapt:attr name="android:fillColor">
${i}    <gradient android:type="linear" android:startX="${sx}" android:startY="${y0}" android:endX="${ex}" android:endY="${ey}" android:startColor="${from}" android:endColor="${to}" />
${i}</aapt:attr>`
}

const GENERATED = '<!-- Written by tools/icons/render-icons.mjs from src/lib/logoDrawing.ts (#783) - change the drawing there. -->'
const vectorHead = (size) => `<?xml version="1.0" encoding="utf-8"?>
${GENERATED}
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="${size}dp"
    android:height="${size}dp"
    android:viewportWidth="108"
    android:viewportHeight="108">`

// Adaptive icon: the launcher shows the middle 72 of the 108 units; the mark takes the same share of
// that as of the tile on the start screen (scale 0.72), and stays inside the 66 dp safe circle. Also the
// monochrome icon.
write(join(res('main', 'drawable-v24'), 'ic_launcher_foreground.xml'), `${vectorHead(108)}
${vectorMark('    ', 0.72, 18)}
</vector>
`)
// The launcher shows only the middle 72 of the 108 units (the rest is room for its effects), so the
// gradient runs across that visible part - over the whole canvas the icon would show only the darker
// middle colours, not the bright ends the start screen has.
for (const v of Object.values(VARIANTS)) {
  write(join(res(v.sourceSet, 'drawable'), 'ic_launcher_background.xml'), `${vectorHead(108)}
    <path android:pathData="M0,0h108v108h-108z">
${gradient('        ', v, 18, 18, 90, 90)}
    </path>
</vector>
`)
}
// Splash logo (Android 12 SplashScreen, compat below): the empty tile, the same for both apps - the
// page's start screen then draws the mark into it (index.html). Without an icon background the icon area
// is 288 dp with a 192 dp circle as mask; the tile (56 of 108 units = 149 dp) fits inside it, and
// index.html draws the tile in the same spot at 149 px, so the splash hands over without a jump.
{
  const v = VARIANTS.release
  write(join(res(v.sourceSet, 'drawable'), 'splash_logo.xml'), `${vectorHead(108)}
    <group android:scaleX="0.56" android:scaleY="0.56" android:translateX="26" android:translateY="26">
        <path android:pathData="M22,0 h56 a22,22 0 0,1 22,22 v56 a22,22 0 0,1 -22,22 h-56 a22,22 0 0,1 -22,-22 v-56 a22,22 0 0,1 22,-22 Z">
${gradient('            ', v, 0, 0, 100, 100)}
        </path>
    </group>
</vector>
`)
}

// Start animation (MainActivity's cover, over the WebView while the page loads): the splash tile, and
// the mark drawing itself into it on the timeline of START_ANIMATION - the same as index.html's CSS.
// An animated vector runs on Android's render thread, so the page's JS loading cannot make it stutter.
{
  const v = VARIANTS.release
  const bars = L.wave.split(/ (?=M)/)
  // The host's triangle is cut out of its disc; here it is a triangle in the tile's colours on the full
  // disc, so the disc can come with the line and the triangle on Enter.
  const [hostDisc, hostTriangle] = L.host.split(/ (?=M)/)
  const trianglePoints = [...hostTriangle.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
  const triangleCentre = [0, 1].map((k) => (Math.min(...trianglePoints.map((p) => p[k])) + Math.max(...trianglePoints.map((p) => p[k]))) / 2)
  /** A bar "M x y vH": its centre, the pivot it grows from. */
  const barCentre = (d) => { const [, x, y, h] = d.match(/M([\d.]+) ([\d.]+) v([\d.]+)/).map(Number); return [x, y + h / 2] }
  const scaled = (name, [x, y], inner, from = 0) => `            <group android:name="${name}" android:pivotX="${x}" android:pivotY="${y}" android:scaleX="${from}" android:scaleY="${from}">
${inner}
            </group>`
  const drawing = `    <group android:scaleX="0.56" android:scaleY="0.56" android:translateX="26" android:translateY="26">
        <path android:pathData="M22,0 h56 a22,22 0 0,1 22,22 v56 a22,22 0 0,1 -22,22 h-56 a22,22 0 0,1 -22,-22 v-56 a22,22 0 0,1 22,-22 Z">
${gradient('            ', v, 0, 0, 100, 100)}
        </path>
${L.line.split(/ (?=M)/).map((d, i) => `        <path android:name="l${i + 1}" android:pathData="${xmlPath(d)}" android:strokeColor="${L.ink}" android:strokeWidth="${L.lineWidth}" android:strokeLineCap="round" android:trimPathEnd="0" />`).join('\n')}
${bars.map((d, i) => { const [x, y] = barCentre(d); return `        <group android:name="w${i + 1}" android:pivotX="${x}" android:pivotY="${y}" android:scaleY="0">
            <path android:pathData="${xmlPath(d)}" android:strokeColor="${L.ink}" android:strokeWidth="${L.waveWidth}" android:strokeLineCap="round" />
        </group>` }).join('\n')}
${L.nodes.map((n, i) => scaled(`n${i + 1}`, n, `                <path android:fillColor="${L.ink}" android:pathData="${circle(n, L.nodeRadius)}" />`).replace(/^ {4}/gm, '')).join('\n')}
        <group android:name="r" android:pivotX="50" android:pivotY="50">
            <path android:name="rp" android:pathData="${circle([50, 50], 11)}" android:strokeColor="${L.ink}" android:strokeWidth="2.5" android:strokeAlpha="0" />
        </group>
        <group android:name="h" android:pivotX="50" android:pivotY="50" android:scaleX="0" android:scaleY="0">
            <path android:fillColor="${L.ink}" android:fillAlpha="0.22" android:fillType="evenOdd" android:pathData="${xmlPath(L.halo)}" />
            <path android:fillColor="${L.ink}" android:pathData="${xmlPath(hostDisc)}" />
        </group>
        <group android:name="pt" android:pivotX="${triangleCentre[0]}" android:pivotY="${triangleCentre[1]}" android:scaleX="0" android:scaleY="0">
            <path android:pathData="${xmlPath(hostTriangle)}">
${gradient('                ', v, 0, 0, 100, 100)}
            </path>
        </group>
    </group>`
  const anim = (prop, from, to, [delay, duration], interpolator) =>
    `<objectAnimator android:propertyName="${prop}" android:valueFrom="${from}" android:valueTo="${to}" android:valueType="floatType" android:startOffset="${delay}" android:duration="${duration}" android:interpolator="@android:anim/${interpolator}" />`
  const target = (name, ...animators) => `    <target android:name="${name}">
        <aapt:attr name="android:animation">
            <set>
${animators.map((a) => `                ${a}`).join('\n')}
            </set>
        </aapt:attr>
    </target>`
  const pop = (name, timing) => target(name, anim('scaleX', 0, 1, timing, 'overshoot_interpolator'), anim('scaleY', 0, 1, timing, 'overshoot_interpolator'))
  const targets = [
    ...A.line.map((t, i) => target(`l${i + 1}`, anim('trimPathEnd', 0, 1, t, 'linear_interpolator'))),
    ...A.nodes.map((t, i) => pop(`n${i + 1}`, t)),
    pop('h', A.host),
    pop('pt', A.play),
    target('r', anim('scaleX', 1, 3.2, A.ripple, 'decelerate_interpolator'), anim('scaleY', 1, 3.2, A.ripple, 'decelerate_interpolator')),
    // Android's render thread applies every animator's start value at once, so the ring would show
    // before its turn: keyframes keep it invisible until then.
    (() => {
      const [delay, duration] = A.ripple
      const at = (ms) => Math.round((ms / (delay + duration)) * 1000) / 1000
      return target('rp', `<objectAnimator android:duration="${delay + duration}">
                    <propertyValuesHolder android:propertyName="strokeAlpha" android:valueType="floatType">
                        <keyframe android:fraction="0" android:value="0" />
                        <keyframe android:fraction="${at(delay)}" android:value="0" />
                        <keyframe android:fraction="${at(delay + 1)}" android:value="0.55" />
                        <keyframe android:fraction="1" android:value="0" android:interpolator="@android:anim/decelerate_interpolator" />
                    </propertyValuesHolder>
                </objectAnimator>`)
    })(),
    ...bars.map((_, i) => target(`w${i + 1}`, anim('scaleY', 0, 1, [A.wave.delay + A.wave.step * (bars.length - 1 - i), A.wave.duration], 'overshoot_interpolator'))),
  ]
  write(join(res(v.sourceSet, 'drawable'), 'splash_animated.xml'), `<?xml version="1.0" encoding="utf-8"?>
${GENERATED}
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt">
    <aapt:attr name="android:drawable">
        <vector
            android:width="288dp"
            android:height="288dp"
            android:viewportWidth="108"
            android:viewportHeight="108">
${drawing.replace(/^/gm, '        ')}
        </vector>
    </aapt:attr>
${targets.join('\n')}
</animated-vector>
`)
  // When MainActivity's cover may go: the animation is through and has stood still for a moment.
  write(join(res(v.sourceSet, 'values'), 'start_animation.xml'), `<?xml version="1.0" encoding="utf-8"?>
${GENERATED}
<resources>
    <integer name="start_total">${A.total}</integer>
    <integer name="start_hold">${A.hold}</integer>
</resources>
`)

  // The name below the logo, typed as on a command line: in index.html's spot and size (the text 180 px
  // wide, its top 98 px below the centre), the caret's room left and right of it.
  const T = A.total
  const fraction = (ms) => Math.round((ms / T) * 10000) / 10000
  /** One property on the whole timeline: [ms, value, interpolator?] points; a jump is two points 1 ms apart. */
  const timeline = (prop, points) => `<objectAnimator android:duration="${T}">
                    <propertyValuesHolder android:propertyName="${prop}" android:valueType="floatType">
${points.map(([ms, value, interpolator]) => `                        <keyframe android:fraction="${fraction(ms)}" android:value="${value}"${interpolator ? ` android:interpolator="@android:anim/${interpolator}"` : ''} />`).join('\n')}
                    </propertyValuesHolder>
                </objectAnimator>`
  /** `value` from `ms` on, `before` until then. */
  const from = (ms, before, value) => [[0, before], [ms, before], [ms + 1, value], [T, value]]
  const typing = A.typing
  const caretGap = 6
  const caretAt = (i) => (i < 0 ? 0 : WORDMARK.letters[i].caret - WORDMARK.caret.start)
  const caretMoves = [[0, 0], ...typing.letters.flatMap((ms, i) => [[ms, caretAt(i - 1)], [ms + 1, caretAt(i)]]), [T, caretAt(WORDMARK.letters.length - 1)]]
  const caretShows = [[0, 0], [typing.caret, 0], [typing.caret + 1, 1], [typing.blink[0], 1], [typing.blink[0] + 1, 0], [typing.blink[1], 0], [typing.blink[1] + 1, 1], [typing.enter, 1], [typing.enter + 1, 0], [T, 0]]
  const [px1, py1, px2, py2] = WORDMARK.playBox
  const playPivot = [(px1 + px2) / 2, (py1 + py2) / 2]
  const playEnd = A.play[0] + A.play[1]
  const playPops = [[0, 0], [A.play[0], 0], [playEnd, 1, 'overshoot_interpolator'], ...(playEnd < T ? [[T, 1]] : [])]
  const caretX = WORDMARK.caret.start + caretGap
  const caretPath = `M${caretX},0 h${WORDMARK.caret.width} v${WORDMARK.caret.height} h${-WORDMARK.caret.width} Z`
  const textWidth = 180
  const scale = textWidth / WORDMARK.width
  const round = (n) => Math.round(n * 10) / 10
  const boxWidth = WORDMARK.width + 2 * WORDMARK.pad
  write(join(res(v.sourceSet, 'drawable'), 'splash_wordmark.xml'), `<?xml version="1.0" encoding="utf-8"?>
${GENERATED}
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt">
    <aapt:attr name="android:drawable">
        <vector
            android:width="${round(boxWidth * scale)}dp"
            android:height="${round(WORDMARK.height * scale)}dp"
            android:viewportWidth="${boxWidth}"
            android:viewportHeight="${WORDMARK.height}">
            <group android:translateX="${WORDMARK.pad}">
${WORDMARK.letters.map((l, i) => `                <path android:name="t${i + 1}" android:fillColor="${l.colour}" android:fillAlpha="0" android:pathData="${xmlPath(l.d)}" />`).join('\n')}
                <group android:name="p" android:pivotX="${playPivot[0]}" android:pivotY="${playPivot[1]}" android:scaleX="0" android:scaleY="0">
                    <path android:pathData="${xmlPath(WORDMARK.play)}">
${gradient('                        ', { ...v, diagonal: true }, ...WORDMARK.playBox)}
                    </path>
                </group>
                <group android:name="c">
                    <path android:name="cp" android:fillColor="${WORDMARK.caret.colour}" android:fillAlpha="0" android:pathData="${caretPath}" />
                </group>
            </group>
        </vector>
    </aapt:attr>
${[
    ...typing.letters.map((ms, i) => target(`t${i + 1}`, timeline('fillAlpha', from(ms, 0, 1)))),
    target('c', timeline('translateX', caretMoves)),
    target('cp', timeline('fillAlpha', caretShows)),
    target('p', timeline('scaleX', playPops), timeline('scaleY', playPops)),
  ].join('\n')}
</animated-vector>
`)

  // The same name in index.html (the browser plays it with CSS; in the app the page shows it finished
  // under the cover). Written between the markers, so the start screen and the app cannot drift apart.
  const pct = (ms) => `${Math.round((ms / T) * 100000) / 1000}%`
  const css = [
    '#sb-boot .c { opacity: 0; }',
    '.sb-browser #sb-boot .t { opacity: 0; }',
    '.sb-browser #sb-boot .p { transform: scale(0); transform-box: fill-box; transform-origin: center; }',
    '@keyframes sb-type { to { opacity: 1; } }',
    ...typing.letters.map((ms, i) => `.sb-browser #sb-boot.sb-go .t${i + 1} { animation: sb-type 1ms ${ms}ms forwards; }`),
    `@keyframes sb-caret { ${[
      ...caretShows.filter(([ms], i) => i === 0 || caretShows[i - 1][1] !== caretShows[i][1] || ms === T).map(([ms, value]) => `${pct(ms)} { opacity: ${value}; }`),
      ...caretMoves.filter(([, x], i) => i === 0 || caretMoves[i - 1][1] !== x).map(([ms, x]) => `${pct(ms)} { transform: translateX(${round(x)}px); }`),
    ].join(' ')} }`,
    `.sb-browser #sb-boot.sb-go .c { animation: sb-caret ${T}ms step-end forwards; }`,
    `.sb-browser #sb-boot.sb-go .p { animation: sb-pop ${A.play[1]}ms ${A.play[0]}ms ease-out both; }`,
    '@media (prefers-reduced-motion: reduce) { .sb-browser #sb-boot .t { opacity: 1; } .sb-browser #sb-boot .p { transform: none; } }',
  ]
  const html = `<!-- wordmark: written by tools/icons/render-icons.mjs from src/lib/logoDrawing.ts (#783) - change it there. -->
      <svg class="sb-word" viewBox="${-WORDMARK.pad} 0 ${boxWidth} ${WORDMARK.height}" style="width: ${round(boxWidth * scale)}px; height: ${round(WORDMARK.height * scale)}px; margin-left: ${-round((boxWidth * scale) / 2)}px" aria-label="StageBoard">
        <style>
${css.map((line) => `          ${line}`).join('\n')}
        </style>
        <defs><linearGradient id="sb-word-g" gradientUnits="userSpaceOnUse" x1="${px1}" y1="${py1}" x2="${px2}" y2="${py2}"><stop offset="0" stop-color="${v.from}" /><stop offset="1" stop-color="${v.to}" /></linearGradient></defs>
${WORDMARK.letters.map((l, i) => `        <path class="t t${i + 1}" fill="${l.colour}" d="${l.d}" />`).join('\n')}
        <path class="p" fill="url(#sb-word-g)" d="${WORDMARK.play}" />
        <path class="c" fill="${WORDMARK.caret.colour}" d="${caretPath.replace(/,/g, ' ')}" />
      </svg>
      <!-- /wordmark -->`
  const indexFile = join(pwa, 'index.html')
  const index = readFileSync(indexFile, 'utf8')
  const block = /<!-- wordmark: [\s\S]*?<!-- \/wordmark -->/
  if (!block.test(index)) throw new Error('index.html: the wordmark markers are missing')
  write(indexFile, index.replace(block, html))
}

// --- PNGs ---

const outputs = [
  // PWA: "any" icons are the rounded tile; maskable keeps the mark inside the 80 % safe circle; iOS rounds itself.
  { file: join(pwa, 'public/icon-192.png'), size: 192, variant: 'release', shape: 'rounded', scale: 1 },
  { file: join(pwa, 'public/icon-512.png'), size: 512, variant: 'release', shape: 'rounded', scale: 1 },
  { file: join(pwa, 'public/icon-maskable-512.png'), size: 512, variant: 'release', shape: 'square', scale: 0.82 },
  { file: join(pwa, 'public/apple-touch-icon.png'), size: 180, variant: 'release', shape: 'square', scale: 0.9 },
  // The desktop app (#780): window, taskbar, Dock and tray; electron-builder makes the Windows .ico and the Mac .icns from it.
  { file: join(root, 'packages/desktop/icon.png'), size: 1024, variant: 'release', shape: 'rounded', scale: 1 },
]
const densities = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }
for (const [variant, { sourceSet }] of Object.entries(VARIANTS)) {
  for (const [density, size] of Object.entries(densities)) {
    outputs.push({ file: join(res(sourceSet, `mipmap-${density}`), 'ic_launcher.png'), size, variant, shape: 'rounded', scale: 0.9 })
    outputs.push({ file: join(res(sourceSet, `mipmap-${density}`), 'ic_launcher_round.png'), size, variant, shape: 'circle', scale: 0.82 })
  }
}

write(join(pwa, 'public/logo.svg'), svg('release', 'rounded', 1) + '\n')

const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright')
const browser = await chromium.launch()
const page = await browser.newPage()
for (const out of outputs) {
  await page.setViewportSize({ width: out.size, height: out.size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(out.variant, out.shape, out.scale).replace('<svg ', `<svg width="${out.size}" height="${out.size}" `)}</body></html>`)
  mkdirSync(dirname(out.file), { recursive: true })
  writeFileSync(out.file, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: out.size, height: out.size } }))
}
console.log(`${outputs.length} PNGs`)
await browser.close()
