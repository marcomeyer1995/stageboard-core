import i18n from '../i18n'
import type { NoteNaming } from './chordReference'

export type CircleRing = 'major' | 'minor'

/** One slice of the wheel: which ring, and its position clockwise from the top (0 = C / Am). */
export interface CircleKey {
  ring: CircleRing
  index: number
}

// Only the F#/Gb and C#/Db slices are real keys both ways; Ab, Eb, Bb and F are flat keys whatever
// the naming (G# major would need 8 sharps) - #1151.
const MAJOR_SHARP = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'Ab', 'Eb', 'Bb', 'F'] as const
const MAJOR_FLAT = ['C', 'G', 'D', 'A', 'E', 'B', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F'] as const
/** The relative minors: the same slice on the inner ring, three semitones below the major. */
const MINOR_SHARP = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#', 'F', 'C', 'G', 'D'] as const
const MINOR_FLAT = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'Eb', 'Bb', 'F', 'C', 'G', 'D'] as const

function wrap(index: number): number {
  return ((index % 12) + 12) % 12
}

/** `C`, `F#`, `Am`, `Ebm` - the label on the wheel and in the readout. `naming` only matters where
 * a slice has two spellings (the F#/Gb slice and the ones next to it). */
export function circleLabel(key: CircleKey, naming: NoteNaming): string {
  if (key.ring === 'major') return (naming === 'flat' ? MAJOR_FLAT : MAJOR_SHARP)[wrap(key.index)]
  return `${(naming === 'flat' ? MINOR_FLAT : MINOR_SHARP)[wrap(key.index)]}m`
}

export interface KeyRelations {
  selected: CircleKey
  /** Paralleltonart: the relative major/minor sharing the key signature (C major <-> A minor). */
  relative: CircleKey
  /** Dominante: one step clockwise, a fifth up. */
  dominant: CircleKey
  /** Subdominante: one step counter-clockwise, a fifth down. */
  subdominant: CircleKey
}

export function keyRelations(selected: CircleKey): KeyRelations {
  const index = wrap(selected.index)
  return {
    selected: { ring: selected.ring, index },
    relative: { ring: selected.ring === 'major' ? 'minor' : 'major', index },
    dominant: { ring: selected.ring, index: wrap(index + 1) },
    subdominant: { ring: selected.ring, index: wrap(index - 1) },
  }
}

/** Sharps (positive) or flats (negative) in the key signature. Only the two enharmonic slices
 * follow `naming`: F#/Gb is 6 sharps or 6 flats, C#/Db 7 sharps or 5 flats. From there on it is
 * Ab 4, Eb 3, Bb 2, F 1 flat - never 8 to 11 sharps (#1151). */
export function signatureAccidentals(index: number, naming: NoteNaming): number {
  const position = wrap(index)
  if (position < 6) return position
  if (position < 8 && naming === 'sharp') return position
  return position - 12
}

/** `keine Vorzeichen`, `1 ♯`, `3 ♭`. */
export function describeSignature(index: number, naming: NoteNaming): string {
  const count = signatureAccidentals(index, naming)
  if (count === 0) return i18n.t('widgets:cof.noAccidentals')
  return `${Math.abs(count)} ${count > 0 ? '♯' : '♭'}`
}

/** A related key's label, spelled in the selected key's direction: F major's subdominant is Bb,
 * Db major's is Gb, C# major's dominant is G# (#1151). */
export function relationLabel(key: CircleKey, selected: CircleKey, naming: NoteNaming): string {
  const direction = Math.sign(signatureAccidentals(selected.index, naming))
  const index = wrap(key.index)
  if (index === 8 && direction > 0) return key.ring === 'major' ? 'G#' : 'E#m'
  const spelling: NoteNaming = direction > 0 ? 'sharp' : direction < 0 ? 'flat' : naming
  return circleLabel(key, index === 6 || index === 7 ? spelling : naming)
}

/** SVG path of one ring segment (donut slice), `index` clockwise from 12 o'clock. */
export function wedgePath(cx: number, cy: number, innerRadius: number, outerRadius: number, index: number): string {
  const start = ((index - 0.5) * Math.PI) / 6 - Math.PI / 2
  const end = start + Math.PI / 6
  const point = (radius: number, angle: number) => `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`
  return [
    `M ${point(outerRadius, start)}`,
    `A ${outerRadius} ${outerRadius} 0 0 1 ${point(outerRadius, end)}`,
    `L ${point(innerRadius, end)}`,
    `A ${innerRadius} ${innerRadius} 0 0 0 ${point(innerRadius, start)}`,
    'Z',
  ].join(' ')
}

/** The centre of a slice - where its label goes. */
export function wedgeCentre(cx: number, cy: number, radius: number, index: number): { x: number; y: number } {
  const angle = (index * Math.PI) / 6 - Math.PI / 2
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
}

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11] as const
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11] as const
/** Natural minor. */
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10] as const

/** The seven notes of a key, from its tonic - each letter once, so the spelling matches the key
 * signature: F major is F G A Bb C D E, C# major C# D# E# F# G# A# B# (Marco, 2026-12-15).
 * `label` is the slice's label as shown (`F`, `Gb`, `D#m`). */
export function scaleNotes(key: CircleKey, label: string): string[] {
  const tonic = key.ring === 'minor' ? label.slice(0, -1) : label
  const letterIndex = LETTERS.indexOf(tonic[0] as (typeof LETTERS)[number])
  const accidental = tonic.slice(1)
  const tonicPitch = LETTER_PITCH[letterIndex] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0)
  const steps = key.ring === 'major' ? MAJOR_STEPS : MINOR_STEPS
  return steps.map((step, degree) => {
    const index = (letterIndex + degree) % 7
    const offset = ((((tonicPitch + step - LETTER_PITCH[index]) % 12) + 18) % 12) - 6
    const sign = offset > 0 ? '#'.repeat(offset) : 'b'.repeat(-offset)
    return `${LETTERS[index]}${sign}`
  })
}

/** `F#` -> 6, `Bb` -> 10, `E#` -> 5 - a spelled note's pitch class. */
export function pitchClassOf(note: string): number {
  let pitch: number = LETTER_PITCH[LETTERS.indexOf(note[0] as (typeof LETTERS)[number])] ?? 0
  for (const sign of note.slice(1)) pitch += sign === '#' ? 1 : sign === 'b' ? -1 : 0
  return ((pitch % 12) + 12) % 12
}

/** `C-Dur`, `A-Moll` (`C major`, `A minor`) - a slice's label as a key name. */
export function keyName(key: CircleKey, label: string): string {
  return key.ring === 'major' ? i18n.t('widgets:cof.major', { key: label }) : i18n.t('widgets:cof.minor', { key: label.slice(0, -1) })
}
