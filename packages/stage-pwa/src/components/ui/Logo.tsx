import { useId } from 'react'
import { LOGO_DRAWING as L, WORDMARK as W } from '../../lib/logoDrawing'

/**
 * The StageBoard logo (#783) on its tile, inside an svg in the 100-unit box - the drawing in
 * lib/logoDrawing.ts. A logo is a picture of the brand, so it keeps its colours in every theme.
 */
function LogoTile() {
  const gradient = useId()
  return (
    <>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={L.colours.from} />
          <stop offset="1" stopColor={L.colours.to} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="22" fill={`url(#${gradient})`} />
      <path d={L.line} fill="none" stroke={L.ink} strokeWidth={L.lineWidth} strokeLinecap="round" />
      <path d={L.wave} stroke={L.ink} strokeWidth={L.waveWidth} strokeLinecap="round" />
      {L.nodes.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={L.nodeRadius} fill={L.ink} />
      ))}
      <path d={L.halo} fill={L.ink} fillRule="evenodd" opacity="0.22" />
      <path d={L.host} fill={L.ink} fillRule="evenodd" />
    </>
  )
}

/** The name's height next to the logo (100 units), and the gap between them. */
const LOCKUP_NAME_HEIGHT = 40
const LOCKUP_GAP = 14
const lockupScale = LOCKUP_NAME_HEIGHT / W.height
const LOCKUP_WIDTH = 100 + LOCKUP_GAP + W.width * lockupScale
/** The name's letters (cap height to baseline) centred on the logo. */
const lockupTop = 50 - (W.caret.height * lockupScale) / 2

/**
 * The logo and the name side by side, as wide as its container (#783) - the name as on the start
 * screen (lib/logoDrawing.ts WORDMARK), "stage" grey, "board" in the text colour, so it reads in every
 * theme; the play triangle in the logo's colours.
 */
export function LogoLockup({ className = '' }: { className?: string }) {
  const gradient = useId()
  const [x1, y1, x2, y2] = W.playBox
  return (
    <svg viewBox={`0 0 ${LOCKUP_WIDTH} 100`} role="img" aria-label="StageBoard" className={`block h-auto w-full ${className}`}>
      <LogoTile />
      <g transform={`translate(${100 + LOCKUP_GAP} ${lockupTop}) scale(${lockupScale})`}>
        <defs>
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
            <stop offset="0" stopColor={L.colours.from} />
            <stop offset="1" stopColor={L.colours.to} />
          </linearGradient>
        </defs>
        {W.letters.map((letter, i) => (
          <path key={i} d={letter.d} fill={letter.colour === W.letters[0].colour ? letter.colour : 'currentColor'} />
        ))}
        <path d={W.play} fill={`url(#${gradient})`} />
      </g>
    </svg>
  )
}

/**
 * The name alone, without the logo (Marco, 2026-12-07: in the menus the coloured tile looked like an active control) - "stage"
 * grey, "board" in the text colour, the play triangle in the logo's colours. As high as its class says (`h-…`), width follows.
 */
export function Wordmark({ className = '' }: { className?: string }) {
  const gradient = useId()
  const [x1, y1, x2, y2] = W.playBox
  return (
    <svg viewBox={`0 0 ${W.width} ${W.height}`} role="img" aria-label="StageBoard" className={`block w-auto ${className}`}>
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
          <stop offset="0" stopColor={L.colours.from} />
          <stop offset="1" stopColor={L.colours.to} />
        </linearGradient>
      </defs>
      {W.letters.map((letter, i) => (
        <path key={i} d={letter.d} fill={letter.colour === W.letters[0].colour ? letter.colour : 'currentColor'} />
      ))}
      <path d={W.play} fill={`url(#${gradient})`} />
    </svg>
  )
}
