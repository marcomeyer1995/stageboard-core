import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOGO_DRAWING as L, START_ANIMATION as A, WORDMARK } from './logoDrawing'

/** The copies of the logo that cannot import logoDrawing.ts must still be the same drawing (#783). */
const pkg = join(__dirname, '../..')
const read = (path: string) => readFileSync(join(pkg, path), 'utf8')
/** Android writes path data with commas between numbers. */
const android = (d: string) => d.replace(/(\d) (?=-?\d)/g, '$1,')

describe('the logo is one drawing everywhere (#783)', () => {
  it('the start screen in index.html draws it', () => {
    const html = read('index.html')
    for (const part of L.line.split(/ (?=M)/)) expect(html).toContain(`d="${part}"`)
    expect(html).toContain(`d="${L.halo}"`)
    for (const part of L.host.split(/ (?=M)/)) expect(html).toContain(`d="${part}"`)
    for (const bar of L.wave.split(/ (?=M)/)) expect(html).toContain(`d="${bar}"`)
    for (const [x, y] of L.nodes) expect(html).toContain(`cx="${x}" cy="${y}" r="${L.nodeRadius}"`)
    expect(html).toContain(L.colours.from)
    expect(html).toContain(L.colours.to)
  })

  it('the start screen shows the name as outlines, letter by letter, independent of any font', () => {
    const html = read('index.html')
    const wordmark = read('android/app/src/main/res/drawable/splash_wordmark.xml')
    WORDMARK.letters.forEach((letter, i) => {
      expect(html).toContain(`class="t t${i + 1}" fill="${letter.colour}" d="${letter.d}"`)
      expect(wordmark).toContain(`android:name="t${i + 1}" android:fillColor="${letter.colour}" android:fillAlpha="0" android:pathData="${android(letter.d)}"`)
    })
    expect(html).toContain(`d="${WORDMARK.play}"`)
    expect(wordmark).toContain(`"${android(WORDMARK.play)}"`)
  })

  it('the Android icon and splash were written from it (tools/icons/render-icons.mjs)', () => {
    const icon = read('android/app/src/main/res/drawable-v24/ic_launcher_foreground.xml')
    for (const d of [L.line, L.wave, L.halo, L.host]) expect(icon).toContain(`"${android(d)}"`)
    expect(read('android/app/src/main/res/drawable/ic_launcher_background.xml')).toContain(L.colours.to)
    // The splash is the empty tile the start screen draws into.
    const splash = read('android/app/src/main/res/drawable/splash_logo.xml')
    expect(splash).toContain(L.colours.to)
    expect(splash).not.toContain(android(L.host))
  })

  it('the browser and the Android app play the start animation on the same timeline', () => {
    const html = read('index.html')
    A.line.forEach(([delay, duration], i) => expect(html).toContain(`.l${i + 1} { animation: sb-draw ${duration}ms ${delay}ms`))
    A.nodes.forEach(([delay, duration], i) => expect(html).toContain(`.n${i + 1} { animation: sb-pop ${duration}ms ${delay}ms`))
    expect(html).toContain(`.h { animation: sb-pop ${A.host[1]}ms ${A.host[0]}ms`)
    expect(html).toContain(`.r { animation: sb-ripple ${A.ripple[1]}ms ${A.ripple[0]}ms`)
    A.typing.letters.forEach((ms, i) => expect(html).toContain(`.t${i + 1} { animation: sb-type 1ms ${ms}ms forwards`))
    expect(html).toContain(`.p { animation: sb-pop ${A.play[1]}ms ${A.play[0]}ms`)
    expect(html).toContain(`.pt { animation: sb-pop ${A.play[1]}ms ${A.play[0]}ms`)
    expect(html).toContain(`.w { animation: sb-grow ${A.wave.duration}ms`)
    for (let i = 0; i < 6; i++) expect(html).toContain(`animation-delay:${A.wave.delay + A.wave.step * (5 - i)}ms`)
    expect(html).toContain(`: ${A.total + A.hold})`)

    const avd = read('android/app/src/main/res/drawable/splash_animated.xml')
    for (const d of [...L.line.split(/ (?=M)/), L.halo, ...L.host.split(/ (?=M)/)]) expect(avd).toContain(`"${android(d)}"`)
    for (const [delay, duration] of [...A.line, ...A.nodes, A.host, A.play, A.ripple]) {
      expect(avd).toContain(`android:startOffset="${delay}" android:duration="${duration}"`)
    }
    // The name: every letter, the caret and the triangle on the one timeline.
    const wordmark = read('android/app/src/main/res/drawable/splash_wordmark.xml')
    expect(wordmark.match(/<objectAnimator android:duration="(\d+)">/g)?.every((m) => m.includes(`"${A.total}"`))).toBe(true)
    for (const name of ['c', 'cp', 'p', ...A.typing.letters.map((_, i) => `t${i + 1}`)]) expect(wordmark).toContain(`<target android:name="${name}">`)
    const values = read('android/app/src/main/res/values/start_animation.xml')
    expect(values).toContain(`name="start_total">${A.total}<`)
    expect(values).toContain(`name="start_hold">${A.hold}<`)
  })
})
