import { describe, expect, it } from 'vitest'
import { ACCENTS, MIN_TEXT_CONTRAST, accentTokens, contrast, fitAccent, fromHex, fromWheel, inkOn, parseChoice, parseRgb, standsOut, toHex, toWheel } from './accentColour'

describe('accent colour (#1077)', () => {
  it('the text on every colour of the palette reads (4.5 : 1 or more)', () => {
    for (const accent of ACCENTS) expect(contrast(accent.rgb, inkOn(accent.rgb)), accent.id).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
  })

  it('every colour of the palette stands out on the dark stage background', () => {
    const darkSurface = [23, 23, 23] as const
    for (const accent of ACCENTS) expect(standsOut(accent.rgb, [darkSurface, [0, 0, 0]]), accent.id).toBe(true)
  })

  it('has no red - red is kept for faults', () => {
    for (const { rgb, id } of ACCENTS) {
      const [r, g, b] = rgb
      expect(r > 200 && g < 100 && b < 100, id).toBe(false)
    }
  })

  it('a light colour does not stand out on a light background', () => {
    expect(standsOut([250, 204, 21], [[255, 255, 255]])).toBe(false)
  })

  it('derives the tokens: hover lighter on dark, darker on light, black text on yellow', () => {
    const dark = accentTokens([250, 204, 21], false)
    expect(dark['--sb-accent']).toBe('250 204 21')
    expect(dark['--sb-accent-ink']).toBe('0 0 0')
    expect(dark['--sb-accent-2']).toBe('250 204 21')
    const [r] = dark['--sb-accent-hover']!.split(' ').map(Number)
    expect(r).toBeGreaterThan(250 - 1)
    const light = accentTokens([59, 130, 246], true)
    expect(light['--sb-accent-hover']!.split(' ').map(Number)[2]).toBeLessThan(246)
  })

  it('reads a token value', () => {
    expect(parseRgb(' 23 23 23 ')).toEqual([23, 23, 23])
    expect(parseRgb('')).toBeNull()
  })

  it('fits every colour of the palette to a light and a dark design, and the text on it still reads', () => {
    for (const backgrounds of [[[255, 255, 255], [250, 250, 250]], [[0, 0, 0], [23, 23, 23]]] as const) {
      for (const accent of ACCENTS) {
        const fitted = fitAccent(accent.rgb, backgrounds)
        expect(standsOut(fitted, backgrounds), accent.id).toBe(true)
        expect(contrast(fitted, inkOn(fitted)), accent.id).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
      }
    }
  })

  it('leaves a colour that already stands out as it is', () => {
    expect(fitAccent([59, 130, 246], [[23, 23, 23]])).toEqual([59, 130, 246])
  })

  it('a yellow on a light design turns darker, keeping its hue', () => {
    const [r, g, b] = fitAccent([250, 204, 21], [[255, 255, 255]])
    expect(r).toBeLessThan(250)
    expect(r).toBeGreaterThan(b)
    expect(g).toBeGreaterThan(b)
  })

  it('the wheel: white in the middle, pure hues at the edge, and back', () => {
    expect(fromWheel(0, 0)).toEqual([255, 255, 255])
    expect(fromWheel(0, 1)).toEqual([255, 0, 0])
    expect(fromWheel(120, 1)).toEqual([0, 255, 0])
    expect(fromWheel(240, 1)).toEqual([0, 0, 255])
    const { hue, saturation } = toWheel([0, 0, 255])
    expect(hue).toBeCloseTo(240)
    expect(saturation).toBeCloseTo(1)
  })

  it('stores a palette colour by name and one of its own as #rrggbb', () => {
    expect(parseChoice('blue')).toBe('blue')
    expect(parseChoice('#3B82F6')).toBe('#3b82f6')
    expect(parseChoice('#xyz')).toBeNull()
    expect(parseChoice(null)).toBeNull()
    expect(toHex([59, 130, 246])).toBe('#3b82f6')
    expect(fromHex('#3b82f6')).toEqual([59, 130, 246])
  })
})
