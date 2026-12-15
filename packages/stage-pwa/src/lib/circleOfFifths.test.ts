import { describe, expect, it } from 'vitest'
import { circleLabel, describeSignature, keyName, keyRelations, relationLabel, scaleNotes, signatureAccidentals, wedgeCentre, wedgePath } from './circleOfFifths'

describe('keyRelations', () => {
  it('finds C major\'s relative minor, dominant and subdominant (the issue\'s acceptance example)', () => {
    const relations = keyRelations({ ring: 'major', index: 0 })
    expect(circleLabel(relations.relative, 'sharp')).toBe('Am')
    expect(circleLabel(relations.dominant, 'sharp')).toBe('G')
    expect(circleLabel(relations.subdominant, 'sharp')).toBe('F')
  })

  it('goes the other way from a minor key', () => {
    const relations = keyRelations({ ring: 'minor', index: 0 }) // A minor
    expect(circleLabel(relations.relative, 'sharp')).toBe('C')
    expect(circleLabel(relations.dominant, 'sharp')).toBe('Em')
    expect(circleLabel(relations.subdominant, 'sharp')).toBe('Dm')
  })

  it('wraps around the top of the wheel', () => {
    expect(keyRelations({ ring: 'major', index: 11 }).dominant.index).toBe(0) // F -> C
    expect(keyRelations({ ring: 'major', index: 0 }).subdominant.index).toBe(11) // C -> F
  })

  it('keeps every relative pair on the same slice: relative keys share a signature', () => {
    for (let index = 0; index < 12; index++) {
      const { relative } = keyRelations({ ring: 'major', index })
      expect(signatureAccidentals(relative.index, 'sharp')).toBe(signatureAccidentals(index, 'sharp'))
    }
  })
})

describe('circleLabel', () => {
  it('spells the ambiguous slices per naming', () => {
    expect(circleLabel({ ring: 'major', index: 6 }, 'sharp')).toBe('F#')
    expect(circleLabel({ ring: 'major', index: 6 }, 'flat')).toBe('Gb')
    expect(circleLabel({ ring: 'minor', index: 6 }, 'sharp')).toBe('D#m')
    expect(circleLabel({ ring: 'minor', index: 6 }, 'flat')).toBe('Ebm')
  })

  it('lists the twelve majors in fifths and their relative minors', () => {
    const majors = Array.from({ length: 12 }, (_, index) => circleLabel({ ring: 'major', index }, 'flat'))
    expect(majors).toEqual(['C', 'G', 'D', 'A', 'E', 'B', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F'])
    const minors = Array.from({ length: 12 }, (_, index) => circleLabel({ ring: 'minor', index }, 'flat'))
    expect(minors).toEqual(['Am', 'Em', 'Bm', 'F#m', 'C#m', 'G#m', 'Ebm', 'Bbm', 'Fm', 'Cm', 'Gm', 'Dm'])
  })
})

describe('key signature', () => {
  it('counts sharps clockwise and flats counter-clockwise', () => {
    expect(describeSignature(0, 'sharp')).toBe('keine Vorzeichen')
    expect(describeSignature(1, 'sharp')).toBe('1 ♯') // G
    expect(describeSignature(11, 'flat')).toBe('1 ♭') // F
    expect(describeSignature(9, 'flat')).toBe('3 ♭') // Eb
    expect(describeSignature(6, 'sharp')).toBe('6 ♯') // F#
    expect(describeSignature(6, 'flat')).toBe('6 ♭') // Gb
    expect(describeSignature(7, 'sharp')).toBe('7 ♯') // C#
    expect(describeSignature(7, 'flat')).toBe('5 ♭') // Db
  })

  it('keeps Ab, Eb, Bb and F flat keys with sharp naming too (#1151: F showed "11 ♯")', () => {
    expect(describeSignature(11, 'sharp')).toBe('1 ♭') // F
    expect(describeSignature(10, 'sharp')).toBe('2 ♭') // Bb
    expect(describeSignature(8, 'sharp')).toBe('4 ♭') // Ab
    for (let index = 0; index < 12; index++) {
      for (const naming of ['sharp', 'flat'] as const) expect(Math.abs(signatureAccidentals(index, naming))).toBeLessThanOrEqual(7)
    }
  })
})

describe('relationLabel', () => {
  it('spells a related key in the selected key\'s direction', () => {
    const f = keyRelations({ ring: 'major', index: 11 })
    expect(relationLabel(f.subdominant, f.selected, 'sharp')).toBe('Bb')
    const db = keyRelations({ ring: 'major', index: 7 })
    expect(relationLabel(db.subdominant, db.selected, 'flat')).toBe('Gb')
    const cSharp = keyRelations({ ring: 'major', index: 7 })
    expect(relationLabel(cSharp.dominant, cSharp.selected, 'sharp')).toBe('G#')
    const b = keyRelations({ ring: 'major', index: 5 })
    expect(relationLabel(b.dominant, b.selected, 'flat')).toBe('F#')
    const c = keyRelations({ ring: 'major', index: 0 })
    expect(relationLabel(c.subdominant, c.selected, 'sharp')).toBe('F')
  })
})

describe('wedge geometry', () => {
  it('draws a closed ring segment and puts twelve labels around the wheel', () => {
    expect(wedgePath(100, 100, 40, 80, 0)).toMatch(/^M .* A 80 80 0 0 1 .* L .* A 40 40 0 0 0 .* Z$/)
    const top = wedgeCentre(100, 100, 60, 0)
    expect(top.x).toBeCloseTo(100)
    expect(top.y).toBeCloseTo(40)
    const bottom = wedgeCentre(100, 100, 60, 6)
    expect(bottom.y).toBeCloseTo(160)
  })
})

describe('keyName', () => {
  it('names a slice as a German key', () => {
    expect(keyName({ ring: 'major', index: 0 }, 'C')).toBe('C-Dur')
    expect(keyName({ ring: 'minor', index: 0 }, 'Am')).toBe('A-Moll')
    expect(keyName({ ring: 'minor', index: 6 }, 'Ebm')).toBe('Eb-Moll')
  })
})

describe('scaleNotes', () => {
  it('spells each key with every letter once, matching its signature', () => {
    expect(scaleNotes({ ring: 'major', index: 0 }, 'C')).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B'])
    expect(scaleNotes({ ring: 'major', index: 11 }, 'F')).toEqual(['F', 'G', 'A', 'Bb', 'C', 'D', 'E'])
    expect(scaleNotes({ ring: 'major', index: 7 }, 'C#')).toEqual(['C#', 'D#', 'E#', 'F#', 'G#', 'A#', 'B#'])
    expect(scaleNotes({ ring: 'major', index: 6 }, 'Gb')).toEqual(['Gb', 'Ab', 'Bb', 'Cb', 'Db', 'Eb', 'F'])
    expect(scaleNotes({ ring: 'minor', index: 0 }, 'Am')).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    expect(scaleNotes({ ring: 'minor', index: 6 }, 'D#m')).toEqual(['D#', 'E#', 'F#', 'G#', 'A#', 'B', 'C#'])
  })

  it('has as many accidentals as the key signature says, for every slice', () => {
    for (let index = 0; index < 12; index++) {
      for (const naming of ['sharp', 'flat'] as const) {
        const count = signatureAccidentals(index, naming)
        const notes = scaleNotes({ ring: 'major', index }, circleLabel({ ring: 'major', index }, naming))
        const sharps = notes.filter((n) => n.endsWith('#')).length
        const flats = notes.filter((n) => n.endsWith('b')).length
        expect(count >= 0 ? sharps : -flats).toBe(count)
        expect(count >= 0 ? flats : sharps).toBe(0)
      }
    }
  })
})
