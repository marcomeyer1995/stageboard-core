import { describe, expect, it } from 'vitest'
import { contrast, parseRgb, type Rgb } from './accentColour'
import { LOOK_TOKENS, NO_LOOK, lookTokens, parseLook } from './lookTokens'

describe('look of one\'s own (#1077 step 2)', () => {
  it('the design\'s own: no tokens', () => {
    expect(lookTokens(NO_LOOK, false)).toEqual({})
  })

  it('corners and shadows', () => {
    expect(lookTokens({ ...NO_LOOK, corners: 'square' }, false)['--sb-radius']).toBe('0px')
    expect(lookTokens({ ...NO_LOOK, corners: 'round' }, false)['--sb-radius-sm']).toBe('0.875rem')
    expect(lookTokens({ ...NO_LOOK, shadows: 'off' }, false)['--sb-shadow']).toBe('none')
  })

  it('high contrast: the faintest text reads at 7 : 1 or more on a dark and on a light background', () => {
    const dark = parseRgb(lookTokens({ ...NO_LOOK, contrast: 'high' }, false)['--sb-ink-faint']!) as Rgb
    const light = parseRgb(lookTokens({ ...NO_LOOK, contrast: 'high' }, true)['--sb-ink-faint']!) as Rgb
    expect(contrast(dark, [23, 23, 23])).toBeGreaterThanOrEqual(7)
    expect(contrast(light, [255, 255, 255])).toBeGreaterThanOrEqual(7)
  })

  it('font: body and mono face as the designs pair them', () => {
    expect(lookTokens({ ...NO_LOOK, font: 'plex' }, false)).toEqual({
      '--sb-font-body': '"IBM Plex Sans Variable", ui-sans-serif, sans-serif',
      '--sb-font-mono': '"IBM Plex Mono", ui-monospace, monospace',
    })
    expect(lookTokens({ ...NO_LOOK, font: 'system' }, false)['--sb-font-mono']).toContain('ui-monospace')
  })

  it('knows every token it can set, to take them away again', () => {
    for (const name of ['--sb-radius', '--sb-radius-pill', '--sb-shadow', '--sb-ink-faint', '--sb-line', '--sb-font-body', '--sb-font-mono']) expect(LOOK_TOKENS).toContain(name)
  })

  it('reads stored choices and ignores anything else', () => {
    expect(parseLook('{"corners":"round","shadows":"on","contrast":"high"}')).toEqual({ corners: 'round', shadows: 'on', contrast: 'high', font: null })
    expect(parseLook('{"font":"manrope"}').font).toBe('manrope')
    expect(parseLook('{"font":"comic-sans"}').font).toBeNull()
    expect(parseLook('{"corners":"wobbly"}')).toEqual(NO_LOOK)
    expect(parseLook('not json')).toEqual(NO_LOOK)
    expect(parseLook(null)).toEqual(NO_LOOK)
  })
})
