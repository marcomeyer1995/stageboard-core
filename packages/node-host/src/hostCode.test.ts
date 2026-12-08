import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { newHostCode, readOrCreateHostCode } from './hostCode.js'

describe('host code (#1082)', () => {
  it('is two groups of three letters and digits - six, unlike the band code and the PIN - without 0/O/1/I/L', () => {
    for (let i = 0; i < 200; i++) expect(newHostCode()).toMatch(/^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/)
  })

  it('is made once and then kept, readable only by the host\'s user', () => {
    const dir = mkdtempSync(join(tmpdir(), 'host-code-'))
    const first = readOrCreateHostCode(dir)
    expect(first).toMatch(/^.{3}-.{3}$/)
    expect(readOrCreateHostCode(dir)).toBe(first)
    expect(readFileSync(join(dir, 'host-code.txt'), 'utf-8').trim()).toBe(first)
    expect(statSync(join(dir, 'host-code.txt')).mode & 0o077).toBe(0)
  })

  it('reads a code typed into the file by hand, in any spelling', () => {
    const dir = mkdtempSync(join(tmpdir(), 'host-code-'))
    writeFileSync(join(dir, 'host-code.txt'), 'abc def\n')
    expect(readOrCreateHostCode(dir)).toBe('ABC-DEF')
  })

  it('replaces a stored code that is not six characters (an old or broken file)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'host-code-'))
    writeFileSync(join(dir, 'host-code.txt'), 'ABCD-EFGH\n')
    expect(readOrCreateHostCode(dir)).toMatch(/^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/)
  })
})
