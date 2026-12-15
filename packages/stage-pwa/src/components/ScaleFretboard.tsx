import { useTranslation } from 'react-i18next'
import { pitchClassOf } from '../lib/circleOfFifths'

/** Standard tuning, drawn as in a tab: high e on top, low E at the bottom. Pitch classes. */
const STRINGS = [4, 11, 7, 2, 9, 4] as const
const STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'] as const
const FRETS = 12
const MARKERS = [3, 5, 7, 9] as const

const NUT_X = 44
const FRET_W = 64
const TOP = 28
const STRING_GAP = 40
const DOT_R = 16

/**
 * Where a key's notes lie on the guitar neck (Marco, 2026-12-15): every fret from the open string
 * to the 12th, each note named as the key spells it, the tonic filled in the accent colour.
 * `notes` from the tonic on (scaleNotes in circleOfFifths.ts).
 */
export function ScaleFretboard({ notes }: { notes: readonly string[] }) {
  const { t } = useTranslation('widgets')
  const byPitch = new Map(notes.map((note) => [pitchClassOf(note), note]))
  const tonic = pitchClassOf(notes[0] ?? 'C')
  const width = NUT_X + FRET_W * FRETS + 12
  const bottom = TOP + STRING_GAP * (STRINGS.length - 1)
  const height = bottom + 44
  const fretCentre = (fret: number) => (fret === 0 ? NUT_X / 2 : NUT_X + FRET_W * (fret - 0.5))

  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t('cof.fretboard', { notes: notes.join(' ') })} className="h-auto w-full">
      {/* Inlays and fret numbers below the neck. */}
      {MARKERS.map((fret) => (
        <circle key={`inlay-${fret}`} cx={fretCentre(fret)} cy={(TOP + bottom) / 2} r={6} className="fill-control-strong" />
      ))}
      <circle cx={fretCentre(12)} cy={TOP + STRING_GAP * 1.5} r={6} className="fill-control-strong" />
      <circle cx={fretCentre(12)} cy={TOP + STRING_GAP * 3.5} r={6} className="fill-control-strong" />
      {[...MARKERS, 12].map((fret) => (
        <text key={`no-${fret}`} x={fretCentre(fret)} y={bottom + 34} textAnchor="middle" fontSize={16} className="fill-ink-faint">
          {fret}
        </text>
      ))}
      {/* Frets, the nut thicker. */}
      {Array.from({ length: FRETS + 1 }, (_, fret) => (
        <line key={`fret-${fret}`} x1={NUT_X + FRET_W * fret} x2={NUT_X + FRET_W * fret} y1={TOP} y2={bottom} className="stroke-ink-faint" strokeWidth={fret === 0 ? 5 : 1.5} />
      ))}
      {STRINGS.map((open, string) => {
        const y = TOP + STRING_GAP * string
        return (
          <g key={`string-${string}`}>
            <line x1={NUT_X} x2={NUT_X + FRET_W * FRETS} y1={y} y2={y} className="stroke-ink-soft" strokeWidth={1 + string * 0.35} />
            {Array.from({ length: FRETS + 1 }, (_, fret) => {
              const pitch = (open + fret) % 12
              const note = byPitch.get(pitch)
              if (!note) return null
              const isTonic = pitch === tonic
              return (
                <g key={`note-${string}-${fret}`} data-testid={isTonic ? 'fret-tonic' : 'fret-note'}>
                  <circle cx={fretCentre(fret)} cy={y} r={DOT_R} className={isTonic ? 'fill-accent' : 'fill-control-strong stroke-ink-faint'} strokeWidth={1} />
                  <text x={fretCentre(fret)} y={y} textAnchor="middle" dominantBaseline="central" fontSize={note.length > 1 ? 14 : 16} fontWeight={700} className={isTonic ? 'fill-accent-ink' : 'fill-ink'}>
                    {note}
                  </text>
                </g>
              )
            })}
            {/* The string's name left of the nut, unless an open-string note sits there. */}
            {!byPitch.has(open) && (
              <text x={NUT_X / 2} y={y} textAnchor="middle" dominantBaseline="central" fontSize={14} className="fill-ink-faint">
                {STRING_NAMES[string]}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
