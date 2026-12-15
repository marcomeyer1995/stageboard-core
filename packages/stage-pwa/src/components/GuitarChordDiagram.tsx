import type { GuitarShape } from '../lib/guitarShapes'

const STRINGS = 6
const FRETS_SHOWN = 5
// Room left of the strings for a two-digit position ("13fr") clear of a barre's rounded end.
const LEFT = 36
const STRING_GAP = 15.2
const TOP = 34
const FRET_GAP = 20

/** A guitar chord box (#24): six strings, five frets, dots where to press (a bar for a barre), `x`/`o` above the
 * muted/open strings, and the starting fret when the shape sits above the nut. Drawn up to 11rem
 * wide, so the 11-12 unit labels render at about the 16px stage floor (at 9rem they were 12px). */
export function GuitarChordDiagram({ shape, className = 'h-full w-full max-w-[11rem]' }: { shape: GuitarShape; className?: string }) {
  const width = LEFT + STRING_GAP * (STRINGS - 1) + 14
  const height = TOP + FRET_GAP * FRETS_SHOWN + 8
  const stringX = (string: number) => LEFT + string * STRING_GAP
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Griffbild" className={className}>
      {Array.from({ length: FRETS_SHOWN + 1 }, (_, line) => (
        <line
          key={`fret-${line}`}
          x1={stringX(0)}
          x2={stringX(STRINGS - 1)}
          y1={TOP + line * FRET_GAP}
          y2={TOP + line * FRET_GAP}
          className="stroke-ink-faint"
          strokeWidth={line === 0 && shape.baseFret === 1 ? 3.5 : 1}
        />
      ))}
      {Array.from({ length: STRINGS }, (_, string) => (
        <line key={`string-${string}`} x1={stringX(string)} x2={stringX(string)} y1={TOP} y2={TOP + FRET_GAP * FRETS_SHOWN} className="stroke-ink-faint" strokeWidth={1} />
      ))}
      {shape.baseFret > 1 && (
        <text x={LEFT - 9} y={TOP + FRET_GAP * 0.65} textAnchor="end" className="fill-ink" fontSize={11} fontWeight={700}>
          {shape.baseFret}fr
        </text>
      )}
      {shape.barre && (
        // The index finger across the strings, as in any chord chart (an F is a barre, not six dots).
        <rect
          data-testid="barre"
          x={stringX(shape.barre.fromString) - 5.6}
          y={TOP + (shape.barre.fret - shape.baseFret) * FRET_GAP + FRET_GAP / 2 - 5.6}
          width={stringX(shape.barre.toString) - stringX(shape.barre.fromString) + 11.2}
          height={11.2}
          rx={5.6}
          className="fill-accent"
        />
      )}
      {shape.frets.map((fret, string) => {
        const x = stringX(string)
        if (fret === null) {
          return (
            <text key={`mark-${string}`} x={x} y={TOP - 9} textAnchor="middle" className="fill-ink-faint" fontSize={12}>
              ×
            </text>
          )
        }
        if (fret === 0) {
          return <circle key={`mark-${string}`} cx={x} cy={TOP - 12} r={3.6} className="fill-none stroke-ink-faint" strokeWidth={1.4} />
        }
        const row = fret - shape.baseFret
        return <circle key={`mark-${string}`} cx={x} cy={TOP + row * FRET_GAP + FRET_GAP / 2} r={5.6} className="fill-accent" />
      })}
    </svg>
  )
}
