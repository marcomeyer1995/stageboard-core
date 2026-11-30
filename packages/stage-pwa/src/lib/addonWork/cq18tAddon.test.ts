import { describe, expect, it } from 'vitest'
import { inProcessAddonMethods } from './inProcessWorker'

/** The CQ-18T's add-on (addons/cq18t-mixer): its real work script, in-process; what it sends is recorded instead of going to a port. */
const methods = inProcessAddonMethods()
async function send(type: string, payload?: Record<string, unknown>, midiChannel = 1) {
  const sent: number[][] = []
  const answer = await methods.call('cq18t-mixer', 'event', { type, ...(payload ? { payload } : {}), midiChannel }, { midi: { send: (bytes) => void sent.push([...bytes]), sendAndWait: async () => null } })
  if (!answer.ok) throw new Error(answer.error.message)
  return { result: answer.body as { status: string; message?: string; data?: unknown }, sent: sent.flat() }
}
const nrpn = (channel: number, msb: number, lsb: number, dataMsb: number, dataLsb: number) => {
  const status = 0xb0 | (channel - 1)
  return [status, 99, msb, status, 98, lsb, status, 6, dataMsb, status, 38, dataLsb]
}

describe('the CQ-18T is its add-on and implements `mixer` (one contract, #964; base capabilities)', () => {
  it('a level to Main LR: NRPN 0x40/Ip-1 with the taper value, on the device\'s channel', async () => {
    const { result, sent } = await send('mixer.setLevel', { channel: 5, mix: 'main', db: 0 }, 2)
    expect(result).toEqual({ status: 'ok', data: { channel: 5, mix: 'main', db: 0 } })
    expect(sent).toEqual(nrpn(2, 0x40, 4, 0x3100 >> 7, 0x3100 & 0x7f))
    // Beyond the table: clamped to +10 dB.
    expect((await send('mixer.setLevel', { channel: 1, mix: 'main', db: 999 })).sent).toEqual(nrpn(1, 0x40, 0, 0x3fc0 >> 7, 0x3fc0 & 0x7f))
  })

  it('a level on a monitor mix: the address of that input to OutN, as A&H\'s table has it', async () => {
    // Values from the protocol's table (the emulator's addressing.py): Ip1 -> Out1 (0x40, 0x44), Ip1 -> Out6 (0x40, 0x49), Ip12 -> Out1 (0x41, 0x48),
    // Ip13 -> Out4 (0x41, 0x57).
    expect((await send('mixer.setLevel', { channel: 1, mix: 1, db: 0 })).sent).toEqual(nrpn(1, 0x40, 0x44, 0x3100 >> 7, 0x3100 & 0x7f))
    expect((await send('mixer.setLevel', { channel: 1, mix: 6, db: 0 })).sent.slice(0, 6)).toEqual(nrpn(1, 0x40, 0x49, 0, 0).slice(0, 6))
    expect((await send('mixer.setLevel', { channel: 12, mix: 1, db: 0 })).sent.slice(0, 6)).toEqual(nrpn(1, 0x41, 0x48, 0, 0).slice(0, 6))
    expect((await send('mixer.setLevel', { channel: 13, mix: 4, db: 0 })).sent.slice(0, 6)).toEqual(nrpn(1, 0x41, 0x57, 0, 0).slice(0, 6))
  })

  it('a mute of an input or of Main LR, and the read-only Get as the test - never a set', async () => {
    expect((await send('mixer.setMute', { channel: 1, muted: true })).sent).toEqual(nrpn(1, 0x00, 0x00, 0, 1))
    expect((await send('mixer.setMute', { channel: 'main', muted: false })).sent).toEqual(nrpn(1, 0x00, 0x44, 0, 0))
    const test = await send('test')
    expect(test.result).toEqual({ status: 'ok', message: 'Get-Anfrage für Ip1-Mute gesendet.' })
    expect(test.sent).toEqual([...nrpn(1, 0x00, 0x00, 0, 0), 0xb0, 96, 0x7f])
  })

  it('says what is wrong with a cue, in its own words - and sends nothing', async () => {
    expect(await send('mixer.setLevel', { channel: 17, mix: 'main', db: 0 })).toEqual({ result: { status: 'error', message: 'mixer.setLevel: channel muss 1-16 sein.' }, sent: [] })
    expect(await send('mixer.setLevel', { channel: 1, mix: 7, db: 0 })).toEqual({ result: { status: 'error', message: 'mixer.setLevel: mix muss "main" oder 1-6 sein.' }, sent: [] })
    expect(await send('mixer.setLevel', { channel: 1, mix: 'main' })).toEqual({ result: { status: 'error', message: 'mixer.setLevel: db fehlt.' }, sent: [] })
    expect(await send('mixer.setMute', { channel: 99, muted: true })).toEqual({ result: { status: 'error', message: 'mixer.setMute: channel muss 1-16 oder "main" sein.' }, sent: [] })
    // Its own capability no longer has a second spelling of the same thing.
    expect((await send('cq18t.setLevel', { channel: 1, db: 0 })).result).toMatchObject({ status: 'error' })
    expect((await send('something.else')).result).toMatchObject({ status: 'error' })
  })
})
