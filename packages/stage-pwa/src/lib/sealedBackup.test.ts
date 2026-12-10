import { describe, expect, it } from 'vitest'
import { normalizeBandCode, seal, unseal, WrongBandCodeError } from './sealedBackup'

describe('sealed backup part (#1126)', () => {
  it('opens with the band code and gives the documents back', async () => {
    const docs = [{ _id: 'account:marco', password_scheme: 'pbkdf2' }]
    const part = await seal(docs, '12345678', 1000)
    expect(JSON.stringify(part)).not.toContain('marco')
    expect(await unseal(part, '12345678')).toEqual(docs)
  })

  it('refuses a wrong band code', async () => {
    const part = await seal([{ _id: 'x' }], '12345678', 1000)
    await expect(unseal(part, '12345679')).rejects.toBeInstanceOf(WrongBandCodeError)
  })

  it('takes the code with spaces or dashes as typed', async () => {
    const part = await seal([{ _id: 'x' }], '12345678', 1000)
    expect(await unseal(part, '1234 5678')).toEqual([{ _id: 'x' }])
    expect(normalizeBandCode('1234-5678')).toBe('12345678')
  })

  it('makes every file different (random salt and iv)', async () => {
    const a = await seal([{ _id: 'x' }], '12345678', 1000)
    const b = await seal([{ _id: 'x' }], '12345678', 1000)
    expect(a.data).not.toBe(b.data)
  })
})
