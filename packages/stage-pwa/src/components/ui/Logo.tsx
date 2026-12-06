import { useId } from 'react'

/**
 * The StageBoard logo (#783): a rounded S drawn as one line through connected nodes - the band's
 * devices - that runs out into a waveform, with the host in the middle as a play button. The same
 * drawing and brand colours as the app icon (tools/icons/render-icons.mjs, Android res/drawable*):
 * a logo is a picture of the brand, so it keeps its colours in every theme.
 */
export function Logo({ size = 64, className = '' }: { size?: number; className?: string }) {
  const gradient = useId()
  const ink = '#0B0B0F'
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label="StageBoard" className={className}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#F59E0B" />
          <stop offset="1" stopColor="#DB2777" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="22" fill={`url(#${gradient})`} />
      <path d="M72 24 H40 a13 13 0 0 0 0 26 M60 50 a13 13 0 0 1 0 26" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M34 73.5 v5 M38.4 70.5 v11 M42.8 72.5 v7 M47.2 69.5 v13 M51.6 71.5 v9 M56 73.5 v5" stroke={ink} strokeWidth="3.2" strokeLinecap="round" />
      {[[72, 24], [27, 37], [73, 63], [28, 76]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="7" fill={ink} />
      ))}
      <path d="M35 50 a15 15 0 1 0 30 0 a15 15 0 1 0 -30 0 Z M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z" fill={ink} fillRule="evenodd" opacity="0.22" />
      <path d="M39 50 a11 11 0 1 0 22 0 a11 11 0 1 0 -22 0 Z M46.3 43.8 L56.8 50 L46.3 56.2 Z" fill={ink} fillRule="evenodd" />
    </svg>
  )
}
