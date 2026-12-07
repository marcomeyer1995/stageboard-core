import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FONTS } from './lookTokens'
import { BASE_LOOK, THEME_IDS, builtInLook, parseOwnDesign, sameLook } from './ownDesigns'

describe('own designs (#1077)', () => {
  it('reads a stored design and ignores unknown values', () => {
    expect(parseOwnDesign({ id: 'd1', name: 'Open Air', base: 'soft-cards', accent: 'blue', corners: 'round', font: 'comic', extra: 1 })).toEqual({
      id: 'd1',
      name: 'Open Air',
      base: 'soft-cards',
      background: null,
      tint: null,
      accent: 'blue',
      corners: 'round',
      shadows: null,
      contrast: null,
      font: null,
    })
    expect(parseOwnDesign({ id: 'd2', name: 'X', base: 'default', accent: '#12AB34' })?.accent).toBe('#12ab34')
    expect(parseOwnDesign({ id: 'd3', name: 'X', base: 'default', background: 'light', tint: '#7c3aed' })).toMatchObject({ background: 'light', tint: '#7c3aed' })
    expect(parseOwnDesign({ id: 'd4', name: 'X', base: 'default', background: 'grey', tint: 'pink' })).toMatchObject({ background: null, tint: null })
  })

  it('a document without id, name or a known base is not a design', () => {
    expect(parseOwnDesign({ name: 'X', base: 'default' })).toBeNull()
    expect(parseOwnDesign({ id: 'd', base: 'default' })).toBeNull()
    expect(parseOwnDesign({ id: 'd', name: 'X', base: 'disco' })).toBeNull()
    expect(parseOwnDesign(null)).toBeNull()
  })

  it('compares what is drawn, not the name', () => {
    expect(sameLook({ ...builtInLook('default') }, { ...builtInLook('default') })).toBe(true)
    expect(sameLook(builtInLook('default'), { ...builtInLook('default'), corners: 'square' })).toBe(false)
  })
})

describe('what the built-in designs draw (#1077)', () => {
  const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')
  const block = (id: string) => {
    const at = id === 'default' ? css.indexOf(':root {') : css.indexOf(`:root[data-theme="${id}"] {`)
    return css.slice(at, css.indexOf('}', at))
  }
  const token = (id: string, name: string) => block(id).match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim()

  it.each(THEME_IDS)('BASE_LOOK matches index.css for %s', (id) => {
    const own = BASE_LOOK[id]
    expect(token(id, '--sb-accent')).toBe(own.accent.join(' '))
    const radius = token(id, '--sb-radius') ?? token('default', '--sb-radius')
    expect({ square: ['0px'], soft: ['0.5rem'], round: ['1.25rem', '1rem'] }[own.corners]).toContain(radius)
    expect((token(id, '--sb-shadow') ?? 'none') === 'none').toBe(own.shadows === 'off')
    expect(token(id, '--sb-font-body') ?? token('default', '--sb-font-body')).toBe(FONTS[own.font].body)
  })
})
