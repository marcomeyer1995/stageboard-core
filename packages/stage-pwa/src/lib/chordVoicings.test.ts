import { describe, expect, it } from 'vitest'
import db from '@tombatossals/chords-db/lib/guitar.json'
import { parseChordSymbol } from './chordSymbol'
import { soundedPitchClasses, bassPitchClass } from './guitarShapes'
import { chordSignature, loadVoicingDb, voicingsFor, type VoicingDb } from './chordVoicings'

const voicingDb = db as unknown as VoicingDb

function shapesOf(symbol: string) {
  const info = parseChordSymbol(symbol)
  if (!info) throw new Error(symbol)
  return { info, shapes: voicingsFor(voicingDb, info.rootPitchClass, info.semitones, info.bass) }
}

describe('chord voicings from chords-db (#650)', () => {
  it('folds a chord to the same signature however it is spelled', () => {
    expect(chordSignature([0, 4, 7, 10, 14])).toBe('0,2,4,7,10')
    expect(chordSignature([0, 4, 7])).toBe(chordSignature([0, 16, 19]))
  })

  it('gives several voicings of a common chord, the open one first', () => {
    const { shapes } = shapesOf('C')
    expect(shapes.length).toBeGreaterThanOrEqual(3)
    expect(shapes[0]!.frets).toEqual([null, 3, 2, 0, 1, 0])
    expect(shapes[0]!.baseFret).toBe(1)
  })

  it('turns relative frets into absolute ones and keeps the barre', () => {
    const barre = shapesOf('C').shapes.find((shape) => shape.baseFret === 3)
    expect(barre?.frets).toEqual([3, 3, 5, 5, 5, 3])
    expect(barre?.barre).toEqual({ fret: 3, fromString: 0, toString: 5 })
  })

  it('knows types our own table does not (9, m7b5, add9)', () => {
    for (const symbol of ['C9', 'F#m7b5', 'Gadd9', 'Ebmaj9', 'A7sus4']) expect(shapesOf(symbol).shapes.length, symbol).toBeGreaterThan(0)
  })

  it('only shows voicings that sound tones of the chord', () => {
    for (const symbol of ['C', 'C#aug', 'Em', 'Bb7', 'F#m7b5', 'C9', 'Dmaj7', 'Gsus4', 'Abdim7']) {
      const { info, shapes } = shapesOf(symbol)
      const tones = new Set(info.semitones.map((s) => (info.rootPitchClass + s) % 12))
      for (const shape of shapes) expect(soundedPitchClasses(shape.frets).every((pc) => tones.has(pc)), `${symbol} ${shape.frets.join(',')}`).toBe(true)
    }
  })

  it('plays a slash chord with its bass lowest', () => {
    const { shapes } = shapesOf('D/F#')
    expect(shapes.length).toBeGreaterThan(0)
    for (const shape of shapes) expect(bassPitchClass(shape.frets)).toBe(6)
  })

  it('falls back to the plain chord when the collection has no voicing with that bass', () => {
    const { shapes } = shapesOf('C7/Bb')
    expect(shapes.length).toBeGreaterThan(0)
  })

  it('has nothing for a chord the collection lacks, so our own table answers', () => {
    expect(shapesOf('E5').shapes).toEqual([])
  })

  it('loads the collection lazily, once', async () => {
    const first = loadVoicingDb()
    expect(loadVoicingDb()).toBe(first)
    expect(Object.keys((await first).chords)).toHaveLength(12)
  })
})
