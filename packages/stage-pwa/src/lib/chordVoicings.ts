import { get as getChordByName } from '@tonaljs/chord'
import type { Barre, Frets, GuitarShape } from './guitarShapes'
import { STRING_MIDI } from './guitarShapes'
import { noteToPitchClass } from './chordReference'

/**
 * Guitar voicings from chords-db (#650, @tombatossals/chords-db, MIT): several real voicings per
 * chord, with barres, for many more types than our own table (9, 11, add9, m7b5, slash chords …).
 * Pure: the caller loads the data (loadVoicingDb, lazily) and our own generator stays the fallback
 * for what the collection lacks (power chords, sixths on some roots).
 */

/** One voicing as chords-db stores it: frets relative to `baseFret` (1 = the window's first fret), 0 open, -1 muted. */
export interface DbPosition {
  frets: number[]
  baseFret: number
  barres: number[]
}
export interface DbChord {
  key: string
  suffix: string
  positions: DbPosition[]
}
export interface VoicingDb {
  chords: Record<string, DbChord[]>
}

/** The db's keys by pitch class (it spells them this way). */
const DB_KEYS = ['C', 'Csharp', 'D', 'Eb', 'E', 'F', 'Fsharp', 'G', 'Ab', 'A', 'Bb', 'B'] as const
/** How the db spells the bass of its slash chords (`/F#`, `/Bb`). */
const DB_BASS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'] as const

/** Suffixes tonal reads under another name. Those it doesn't know at all (alt, 7sg, maj11, mmaj7b5, mmaj11) are left out. */
const TONAL_SYMBOL: Record<string, string> = { major: '', minor: 'm', mmaj7: 'mMaj7', mmaj9: 'mMaj9', maj7b5: 'M7b5', aug9: '9#5' }
/** Tones the collection plays that tonal's definition leaves out, as is usual on the guitar: the third of an 11, the 11th of a 13. */
const TOLERATED: Record<string, readonly number[]> = { '11': [4], '13': [5], maj13: [5] }

/** A chord type as a set of semitones above the root, octave-folded (`0,4,7,10`) - the same for every spelling of it. */
export function chordSignature(semitones: readonly number[]): string {
  return [...new Set(semitones.map((s) => ((s % 12) + 12) % 12))].sort((a, b) => a - b).join(',')
}

function suffixSemitones(suffix: string): number[] | null {
  const chord = getChordByName(`C${TONAL_SYMBOL[suffix] ?? suffix}`)
  if (chord.empty) return null
  return chord.notes.map((note) => noteToPitchClass(note))
}

function absoluteFrets(position: DbPosition): Frets {
  return position.frets.map((fret) => (fret < 0 ? null : fret === 0 ? 0 : fret + position.baseFret - 1))
}

function toShape(position: DbPosition): GuitarShape {
  const frets = absoluteFrets(position)
  const relative = position.barres[0]
  if (relative === undefined) return { frets, baseFret: position.baseFret }
  const onBarre = position.frets.flatMap((fret, string) => (fret === relative ? [string] : []))
  if (onBarre.length < 2) return { frets, baseFret: position.baseFret }
  const barre: Barre = { fret: relative + position.baseFret - 1, fromString: onBarre[0]!, toString: onBarre[onBarre.length - 1]! }
  return { frets, baseFret: position.baseFret, barre }
}

/** True if the voicing sounds only tones of the chord (plus the bass of a slash chord, which must be lowest). A few entries of the collection are wrong (a C#aug with an F# and a B in it) - those never show. */
function soundsRight(frets: Frets, root: number, chordTones: ReadonlySet<number>, bass: number | null): boolean {
  const sounded = frets.flatMap((fret, string) => (fret === null ? [] : [(STRING_MIDI[string]! + fret) % 12]))
  if (sounded.length === 0) return false
  if (bass !== null && sounded[0] !== bass) return false
  return sounded.every((pc) => chordTones.has((pc - root + 12) % 12) || (bass !== null && pc === bass))
}

interface IndexedSuffix {
  suffix: string
  /** Semitones over the root that may sound: the chord's own plus the tolerated ones. */
  allowed: Set<number>
}

/** chords-db's suffixes by chord signature - built once per loaded db. */
const indexCache = new WeakMap<VoicingDb, Map<string, IndexedSuffix[]>>()

function suffixIndex(db: VoicingDb): Map<string, IndexedSuffix[]> {
  const cached = indexCache.get(db)
  if (cached) return cached
  const index = new Map<string, IndexedSuffix[]>()
  const suffixes = new Set(Object.values(db.chords).flatMap((list) => list.map((chord) => chord.suffix)))
  for (const suffix of suffixes) {
    if (suffix.includes('/')) continue
    const semitones = suffixSemitones(suffix)
    if (!semitones) continue
    const signature = chordSignature(semitones)
    const entry = { suffix, allowed: new Set([...semitones, ...(TOLERATED[suffix] ?? [])]) }
    index.set(signature, [...(index.get(signature) ?? []), entry])
  }
  indexCache.set(db, index)
  return index
}

/**
 * The collection's voicings of a chord, low on the neck to high, wrong entries left out. `semitones`
 * from parseChordSymbol; `bass` the slash chord's bass (`F#`) or null. A slash chord takes the db's
 * own slash voicings (C/E with the E lowest) where it has them, otherwise the plain chord's. Empty
 * when the collection doesn't know the chord.
 */
export function voicingsFor(db: VoicingDb, rootPitchClass: number, semitones: readonly number[], bass: string | null): GuitarShape[] {
  const root = ((rootPitchClass % 12) + 12) % 12
  const list = db.chords[DB_KEYS[root]!] ?? []
  const entries = suffixIndex(db).get(chordSignature(semitones)) ?? []
  const bassPc = bass ? noteToPitchClass(bass) : null

  let shapes: GuitarShape[] = []
  if (bassPc !== null && bassPc !== root) {
    const isMajor = entries.some((e) => e.suffix === 'major')
    const isMinor = entries.some((e) => e.suffix === 'minor')
    const slashSuffix = isMajor ? `/${DB_BASS[bassPc]}` : isMinor ? `m/${DB_BASS[bassPc]}` : null
    const slash = slashSuffix ? list.find((chord) => chord.suffix === slashSuffix) : undefined
    const tones = new Set(semitones.map((s) => s % 12))
    shapes = (slash?.positions ?? []).map(toShape).filter((shape) => soundsRight(shape.frets, root, tones, bassPc))
  }
  if (shapes.length === 0) {
    for (const entry of entries) {
      const chord = list.find((candidate) => candidate.suffix === entry.suffix)
      shapes.push(...(chord?.positions ?? []).map(toShape).filter((shape) => soundsRight(shape.frets, root, entry.allowed, null)))
    }
  }

  const seen = new Set<string>()
  return shapes
    .filter((shape) => {
      const key = shape.frets.join(',')
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((a, b) => lowestFret(a.frets) - lowestFret(b.frets))
}

function lowestFret(frets: Frets): number {
  const fretted = frets.filter((fret): fret is number => fret !== null && fret > 0)
  return fretted.length > 0 ? Math.min(...fretted) : 0
}

let loading: Promise<VoicingDb> | null = null

/** Loads the collection once, on first use (~26 KB compressed, its own chunk) - only when a chord popover opens. */
export function loadVoicingDb(): Promise<VoicingDb> {
  loading ??= import('@tombatossals/chords-db/lib/guitar.json')
    .then((module) => module.default as unknown as VoicingDb)
    .catch((error: unknown) => {
      // A failed load is tried again next time instead of failing for good.
      loading = null
      throw error
    })
  return loading
}
