import { describe, expect, it, vi } from 'vitest'

const calls: { method: string; options?: unknown }[] = []
let saved = true
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: (name: string) =>
    name === 'SaveFile'
      ? {
          begin: async (options: unknown) => void calls.push({ method: 'begin', options }),
          append: async (options: unknown) => void calls.push({ method: 'append', options }),
          cancel: async () => void calls.push({ method: 'cancel' }),
          finish: async () => (calls.push({ method: 'finish' }), { saved }),
        }
      : {},
}))

const { saveFile, SAVE_CHUNK_BYTES, toBase64 } = await import('./native')

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

describe('saving a file in the Android app (#1097)', () => {
  it('hands the bytes over in base64 pieces, then opens "Save as"', async () => {
    calls.length = 0
    saved = true
    const bytes = Uint8Array.from({ length: SAVE_CHUNK_BYTES * 2 + 5 }, (_, i) => i % 251)
    expect(await saveFile('backup.zip', 'application/zip', async (sink) => sink(bytes))).toBe(true)
    expect(calls.map((c) => c.method)).toEqual(['begin', 'append', 'append', 'append', 'finish'])
    expect(calls[0]!.options).toEqual({ name: 'backup.zip', mimeType: 'application/zip' })
    const sent = calls.filter((c) => c.method === 'append').flatMap((c) => [...decode((c.options as { data: string }).data)])
    expect(sent).toEqual([...bytes])
  })

  it('reports a cancelled dialog', async () => {
    saved = false
    expect(await saveFile('backup.zip', 'application/zip', async (sink) => sink(new Uint8Array([1])))).toBe(false)
  })

  it('never asks where to save when writing failed half way', async () => {
    calls.length = 0
    await expect(
      saveFile('backup.zip', 'application/zip', async (sink) => {
        await sink(new Uint8Array([1, 2]))
        throw new Error('track missing')
      }),
    ).rejects.toThrow('track missing')
    expect(calls.map((c) => c.method)).toEqual(['begin', 'append', 'cancel'])
  })

  it('encodes large chunks as base64 without overflowing the call stack', () => {
    const bytes = new Uint8Array(300_000).fill(65)
    expect(toBase64(bytes)).toBe(btoa('A'.repeat(300_000)))
  })
})
