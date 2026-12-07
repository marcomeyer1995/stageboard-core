import { describe, expect, it } from 'vitest'
import { contrast, MIN_TEXT_CONTRAST, parseRgb, type Rgb } from './accentColour'
import { BACKGROUNDS, backgroundTokens, type Tint } from './backgroundTokens'

const rgb = (tokens: Record<string, string>, name: string) => parseRgb(tokens[name]!) as Rgb

describe('backgrounds and text colours of an own design (#1077)', () => {
  const tints: Tint[] = ['neutral', 'warm', 'cool', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#7c3aed']

  it.each(BACKGROUNDS)('%s: every text colour reads on page, cards and controls - for any tint', (background) => {
    for (const tint of tints) {
      const t = backgroundTokens(background, tint)
      for (const bg of ['--sb-stage', '--sb-surface', '--sb-control']) {
        expect(contrast(rgb(t, '--sb-ink-faint'), rgb(t, bg)), `${tint} faint on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST)
        expect(contrast(rgb(t, '--sb-ink'), rgb(t, bg)), `${tint} ink on ${bg}`).toBeGreaterThanOrEqual(7)
      }
    }
  })

  it('black keeps the page truly black; light is light with a light colour scheme', () => {
    expect(backgroundTokens('black', 'warm')['--sb-stage']).toBe('0 0 0')
    expect(backgroundTokens('light', 'neutral')['color-scheme']).toBe('light')
    expect(backgroundTokens('light', 'neutral')['--sb-surface']).toBe('255 255 255')
  })

  it('a tint colours the surfaces a little, neutral not at all', () => {
    const [r, , b] = rgb(backgroundTokens('dark', 'cool'), '--sb-surface')
    expect(b).toBeGreaterThan(r)
    const [nr, ng, nb] = rgb(backgroundTokens('dark', 'neutral'), '--sb-surface')
    expect(nr === ng && ng === nb).toBe(true)
  })
})
