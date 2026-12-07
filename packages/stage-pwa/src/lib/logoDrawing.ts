/**
 * The StageBoard logo (#783) as data: a rounded S drawn as one line through connected nodes - the
 * band's devices - that runs out into a waveform, with the host in the middle as a play button.
 * The triangle is cut out of the host, so the line stops at the host instead of running through it.
 * All in a 100-unit box.
 *
 * The one drawing behind every place the logo appears: the in-app LogoLockup (components/ui/Logo.tsx),
 * the start screen before the app has loaded (index.html), and every app icon
 * (tools/icons/render-icons.mjs renders the PNGs and writes the Android vectors).
 * logoDrawing.test.ts checks that those copies still match this one.
 */
export const LOGO_DRAWING = {
  /** The S: top stroke and upper bow, then lower bow - broken at the host. */
  line: 'M72 24 H40 a13 13 0 0 0 0 26 M60 50 a13 13 0 0 1 0 26',
  lineWidth: 5,
  /** The waveform the S runs out into, bar by bar. */
  wave: 'M34 73.5 v5 M38.4 70.5 v11 M42.8 72.5 v7 M47.2 69.5 v13 M51.6 71.5 v9 M56 73.5 v5',
  waveWidth: 3.2,
  /** The devices: end of the top stroke, both bows, end of the waveform. */
  nodes: [[72, 24], [27, 37], [73, 63], [28, 76]] as const,
  nodeRadius: 7,
  /** A faint ring around the host. */
  halo: 'M35 50 a15 15 0 1 0 30 0 a15 15 0 1 0 -30 0 Z M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z',
  /** The host with the play triangle cut out (even-odd). */
  host: 'M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z M46.3 43.8 L56.8 50 L46.3 56.2 Z',
  ink: '#0B0B0F',
  /** Release app: sunset, top left to bottom right. */
  colours: { from: '#F59E0B', to: '#DB2777' },
} as const

/**
 * The start animation (#783), in ms from the first visible frame: [delay, duration]. Drawn the same in
 * the browser (index.html) and in the Android app (an animated vector, run on Android's render thread
 * while the page's JS is still loading) - tools/icons/render-icons.mjs writes both from here. The S
 * draws itself (the line at an even speed, each node pops as the line reaches it) while the name is
 * typed below it as on a command line; Enter - the caret goes - and both play triangles appear: in the host
 * in the logo and the triangle in the o.
 */
export const START_ANIMATION = {
  /** The two halves of the line (left of the host, right of it). */
  line: [[110, 552], [773, 368]],
  /** The nodes in the order of the line. */
  nodes: [[0, 405], [497, 405], [938, 405], [1398, 405]],
  /** The waveform bars grow right to left, one after the other. */
  wave: { delay: 1141, step: 46, duration: 368 },
  typing: {
    /** The caret shows. */
    caret: 184,
    /** When each letter of the name appears - a human rhythm, a pause between "stage" and "board". */
    letters: [460, 570, 653, 773, 856, 1030, 1122, 1214, 1325, 1408],
    /** The caret blinks once after the last letter: off, on. */
    blink: [1582, 1730],
    /** Enter: the caret goes, the play symbols appear. */
    enter: 1877,
  },
  /** The host's disc (with its halo) pops as the line reaches it. */
  host: [650, 405],
  /** On Enter the play triangles pop: in the host and in the o; the host sends a ripple. */
  play: [1877, 478],
  ripple: [1950, 1030],
  /** Until the play symbols have settled. */
  total: 2355,
  /** Then the finished logo and name stand still this long before the app shows. */
  hold: 1200,
} as const

/**
 * The name below the logo on the start screen (#783): "stage" light and grey, "board" bold and white,
 * its o the host - a full disc, the play triangle in the logo's colours on top. Outlines of Sora Light
 * and Bold (SIL Open Font License), so it shows before any font has loaded and offline. Letter by
 * letter, for typing: each with the caret's spot after it. Units: its own, the text's box from 0,0 to
 * width x height (the caret may stand right of it, inside `pad`). Written with opentype.js (size 100,
 * letter spacing -0.02, the o of "board" replaced by the disc).
 */
export const WORDMARK = {
  width: 561.3,
  height: 93.7,
  /** Room left and right of the text, for the caret after the last letter. */
  pad: 24,
  /** The caret: a bar from the top of the box to the baseline, in the logo's first colour. */
  caret: { start: -5.1, width: 10, height: 73, colour: '#F59E0B' },
  letters: [
    { colour: '#8B8B94', caret: 45.8, d: 'M21.3 74.5L21.3 74.5Q11.1 74.5 5.6 70.1Q0.1 65.6 0 58.1L0 58.1L7 58.1Q7.2 61.9 10.5 65Q13.7 68.1 21.3 68.1L21.3 68.1Q28.4 68.1 32 65.2Q35.5 62.2 35.5 58L35.5 58Q35.5 54.1 32.6 52Q29.6 49.8 24 49.2L24 49.2L18 48.6Q10.8 47.8 6.4 44.2Q1.9 40.5 1.9 34.1L1.9 34.1Q1.9 29.4 4.3 25.9Q6.7 22.4 11.1 20.4Q15.4 18.5 21.3 18.5L21.3 18.5Q29.8 18.5 35.2 22.5Q40.5 26.5 40.6 33.9L40.6 33.9L33.6 33.9Q33.5 30.1 30.4 27.5Q27.3 24.9 21.3 24.9L21.3 24.9Q15.1 24.9 12.1 27.6Q9 30.3 9 34.2L9 34.2Q9 37.5 11.3 39.7Q13.6 41.8 18.5 42.3L18.5 42.3L24.5 42.9Q32.5 43.8 37.6 47.5Q42.6 51.2 42.6 58.1L42.6 58.1Q42.6 62.8 40 66.6Q37.3 70.3 32.5 72.4Q27.7 74.5 21.3 74.5Z' },
    { colour: '#8B8B94', caret: 85.7, d: 'M83.1 73.6L74.7 73.6Q69.2 73.6 65.2 72Q61.2 70.4 59 66.6Q56.8 62.7 56.8 56.2L56.8 56.2L56.8 3.4L64 3.4L64 57.3Q64 61.9 66.5 64.4Q69 66.8 73.6 66.8L73.6 66.8L83.1 66.8L83.1 73.6ZM83.1 25.8L47.3 25.8L47.3 20.1L83.1 20.1L83.1 25.8Z' },
    { colour: '#8B8B94', caret: 140.6, d: 'M133.6 73L127.6 73L127.6 57.1L126.4 57.1L126.4 38.3Q126.4 32.4 123.3 29.3Q120.2 26.1 113.7 26.1L113.7 26.1Q110.7 26.1 107.7 26.2Q104.6 26.3 101.9 26.4Q99.1 26.6 97 26.8L97 26.8L97 20.2Q99.2 20 101.5 19.8Q103.8 19.6 106.3 19.5Q108.7 19.5 111 19.5L111 19.5Q119.1 19.5 124.1 21.5Q129 23.5 131.3 27.8Q133.6 32 133.6 39L133.6 39L133.6 73ZM109.7 74.4L109.7 74.4Q104.1 74.4 99.8 72.4Q95.5 70.4 93.2 66.6Q90.8 62.8 90.8 57.4L90.8 57.4Q90.8 52.1 93.3 48.4Q95.7 44.7 100.4 42.8Q105 40.8 111.6 40.8L111.6 40.8L127.1 40.8L127.1 46.5L111.1 46.5Q104.8 46.5 101.5 49.6Q98.1 52.6 98.1 57.5L98.1 57.5Q98.1 62.5 101.6 65.5Q105.1 68.4 111.1 68.4L111.1 68.4Q114.8 68.4 118.2 67.1Q121.6 65.7 123.9 62.5Q126.2 59.2 126.4 53.5L126.4 53.5L128.6 56.6Q128.2 62.5 125.8 66.5Q123.4 70.4 119.3 72.4Q115.2 74.4 109.7 74.4Z' },
    { colour: '#8B8B94', caret: 205.7, d: 'M170.5 93.7L170.5 93.7Q166.8 93.7 163 93.4Q159.3 93 155.9 92.5L155.9 92.5L155.9 86.1Q159.5 86.6 163.5 87Q167.4 87.3 170.9 87.3L170.9 87.3Q178.5 87.3 183 85.3Q187.5 83.3 189.5 79Q191.4 74.6 191.4 67.5L191.4 67.5L191.4 56.9L194.2 49.5Q194 57.1 191 62.6Q188 68 182.9 70.9Q177.8 73.8 171.3 73.8L171.3 73.8Q165.6 73.8 161 71.6Q156.3 69.4 153 65.6Q149.7 61.7 147.9 56.8Q146.1 51.9 146.1 46.5L146.1 46.5L146.1 45.1Q146.1 39.8 147.9 34.9Q149.7 30.1 153 26.3Q156.3 22.6 161 20.4Q165.8 18.3 171.6 18.3L171.6 18.3Q178.6 18.3 183.8 21.4Q189 24.5 192 30Q194.9 35.5 195.1 42.9L195.1 42.9L192.7 41.6L192.7 20.1L198.6 20.1L198.6 67.2Q198.6 76.7 195.8 82.5Q193 88.3 186.9 91Q180.7 93.7 170.5 93.7ZM172.6 66.9L172.6 66.9Q178 66.9 182.3 64.6Q186.5 62.2 189 57.9Q191.5 53.6 191.5 47.9L191.5 47.9L191.5 43Q191.5 37.5 189 33.4Q186.4 29.3 182.2 27Q178 24.7 172.6 24.7L172.6 24.7Q166.8 24.7 162.5 27.5Q158.2 30.3 155.9 35.1Q153.6 39.8 153.6 45.8L153.6 45.8Q153.6 51.9 156 56.7Q158.3 61.5 162.6 64.2Q166.9 66.9 172.6 66.9Z' },
    { colour: '#8B8B94', caret: 264.6, d: 'M237.5 74.7L237.5 74.7Q230.7 74.7 225.7 72.4Q220.7 70 217.5 66.1Q214.3 62.1 212.8 57.2Q211.2 52.3 211.2 47.1L211.2 47.1L211.2 45.7Q211.2 40.6 212.8 35.7Q214.3 30.8 217.5 26.9Q220.7 23 225.6 20.7Q230.4 18.3 236.9 18.3L236.9 18.3Q245.2 18.3 250.8 22Q256.3 25.7 259.1 31.4Q261.9 37.2 261.9 43.8L261.9 43.8L261.9 47.7L214.6 47.7L214.6 41.9L256.7 41.9L254.8 44.8Q254.8 38.9 252.8 34.4Q250.7 30 246.8 27.4Q242.8 24.9 236.9 24.9L236.9 24.9Q230.7 24.9 226.6 27.8Q222.5 30.7 220.5 35.5Q218.4 40.3 218.4 46.4L218.4 46.4Q218.4 52.4 220.5 57.4Q222.5 62.3 226.8 65.2Q231 68.1 237.5 68.1L237.5 68.1Q244.4 68.1 248.7 65Q253 61.8 254 57.5L254 57.5L261 57.5Q260 62.8 256.8 66.7Q253.6 70.5 248.7 72.6Q243.8 74.7 237.5 74.7Z' },
    { colour: '#FAFAFA', caret: 334.9, d: 'M307.6 74.8L307.6 74.8Q300.9 74.8 295.8 72Q290.7 69.1 287.8 63.7Q284.9 58.3 284.7 50.5L284.7 50.5L286.6 50.5L286.6 73L273.9 73L273.9 0L289.9 0L289.9 37.1L286.1 41.9Q286.4 33.6 289.3 27.9Q292.1 22.3 297.1 19.4Q302.1 16.6 308.5 16.6L308.5 16.6Q314.1 16.6 318.7 18.7Q323.2 20.7 326.4 24.4Q329.6 28.2 331.4 33.3Q333.1 38.4 333.1 44.4L333.1 44.4L333.1 46.6Q333.1 52.6 331.4 57.7Q329.6 62.8 326.3 66.7Q322.9 70.5 318.2 72.7Q313.5 74.8 307.6 74.8ZM303.4 61.4L303.4 61.4Q307.5 61.4 310.6 59.4Q313.6 57.4 315.3 53.8Q317 50.1 317 45.5L317 45.5Q317 40.8 315.3 37.3Q313.6 33.8 310.6 31.8Q307.5 29.9 303.4 29.9L303.4 29.9Q299.8 29.9 296.6 31.6Q293.4 33.3 291.5 36.4Q289.5 39.6 289.5 44.1L289.5 44.1L289.5 47.8Q289.5 52.1 291.6 55.2Q293.6 58.2 296.8 59.8Q300 61.4 303.4 61.4Z' },
    { colour: '#FAFAFA', caret: 401, d: 'M339.7 45.6 a29.3 29.3 0 1 0 58.6 0 a29.3 29.3 0 1 0 -58.6 0 Z' },
    { colour: '#FAFAFA', caret: 458.4, d: 'M454.1 73L441.4 73L441.4 56.8L438.7 56.8L438.7 39.2Q438.7 35 436.7 32.9Q434.7 30.8 430.3 30.8L430.3 30.8Q428.1 30.8 424.5 30.9Q420.9 31 417.1 31.2Q413.3 31.4 410.2 31.6L410.2 31.6L410.2 18.1Q412.5 17.9 415.6 17.7Q418.7 17.5 422 17.4Q425.3 17.3 428.2 17.3L428.2 17.3Q436.6 17.3 442.4 19.7Q448.1 22.1 451.1 26.9Q454.1 31.8 454.1 39.4L454.1 39.4L454.1 73ZM423.9 74.4L423.9 74.4Q418 74.4 413.6 72.3Q409.1 70.2 406.6 66.3Q404.1 62.3 404.1 56.8L404.1 56.8Q404.1 50.8 407.2 47Q410.3 43.1 415.9 41.3Q421.5 39.4 428.8 39.4L428.8 39.4L440.5 39.4L440.5 48.3L428.7 48.3Q424.5 48.3 422.3 50.3Q420 52.4 420 55.9L420 55.9Q420 59.2 422.3 61.3Q424.5 63.3 428.7 63.3L428.7 63.3Q431.4 63.3 433.6 62.4Q435.7 61.4 437.1 59.1Q438.5 56.8 438.7 52.7L438.7 52.7L442.5 56.7Q442 62.4 439.8 66.3Q437.5 70.2 433.6 72.3Q429.6 74.4 423.9 74.4Z' },
    { colour: '#FAFAFA', caret: 498.2, d: 'M481.7 73L465.7 73L465.7 18.2L478.4 18.2L478.4 41.7L478.1 41.7Q478.1 30.1 483.1 23.8Q488 17.5 497.4 17.5L497.4 17.5L499.5 17.5L499.5 31.3L495.5 31.3Q488.9 31.3 485.3 34.9Q481.7 38.4 481.7 45.1L481.7 45.1L481.7 73Z' },
    { colour: '#FAFAFA', caret: 566.5, d: 'M528.1 74.8L528.1 74.8Q522.3 74.8 517.6 72.7Q512.8 70.6 509.3 66.9Q505.8 63.1 504 58Q502.1 52.9 502.1 47L502.1 47L502.1 44.7Q502.1 38.8 503.9 33.7Q505.6 28.6 509 24.8Q512.3 20.9 517 18.8Q521.7 16.6 527.5 16.6L527.5 16.6Q534.1 16.6 538.9 19.4Q543.7 22.3 546.4 27.8Q549.1 33.4 549.4 41.5L549.4 41.5L545.2 37.6L545.2 0L561.3 0L561.3 73L548.6 73L548.6 50.3L550.8 50.3Q550.5 58.1 547.6 63.6Q544.6 69.1 539.6 72Q534.6 74.8 528.1 74.8ZM532.1 61.4L532.1 61.4Q535.8 61.4 538.9 59.8Q541.9 58.1 543.8 54.9Q545.6 51.7 545.6 47.2L545.6 47.2L545.6 43.5Q545.6 39.1 543.7 36.1Q541.8 33.1 538.7 31.5Q535.6 29.9 532 29.9L532 29.9Q528 29.9 524.9 31.9Q521.7 34 519.9 37.6Q518.1 41.1 518.1 45.8L518.1 45.8Q518.1 50.6 519.9 54.1Q521.7 57.6 524.9 59.5Q528.1 61.4 532.1 61.4Z' },
  ],
  /**
   * The play triangle in the o (letter 7), in the same proportions to its disc as the host's triangle
   * in the logo; in the logo's gradient across this box [x1, y1, x2, y2].
   */
  play: 'M359.1 29.1 L387.1 45.6 L359.1 62.1 Z',
  playBox: [359.1, 29.1, 387.1, 62.1],
} as const
