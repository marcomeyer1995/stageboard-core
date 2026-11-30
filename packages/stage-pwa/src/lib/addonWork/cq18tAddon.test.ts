import { describe, expect, it } from 'vitest'
import { inProcessAddonMethods } from './inProcessWorker'

/** The CQ-18T's add-on (addons/cq18t-mixer): its real work script, in-process; what it sends is recorded instead of going to a port. */
const methods = inProcessAddonMethods()
const published: { addonId: string; body: unknown }[] = []
methods.onState((addonId, body) => void published.push({ addonId, body }))
async function send(type: string, payload?: Record<string, unknown>, midiChannel = 1, device?: string) {
  const sent: number[][] = []
  const answer = await methods.call('cq18t-mixer', 'event', { type, ...(payload ? { payload } : {}), ...(device ? { device } : {}), midiChannel }, { midi: { send: (bytes) => void sent.push([...bytes]), sendAndWait: async () => null } })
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

describe('the desk\'s state, both ways (docs/36 §5a, the `mixer` state)', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const heard = async (data: number[], midiChannel = 1) => {
    published.length = 0
    const answer = await methods.call('cq18t-mixer', 'midiIn', { device: 'desk', data, midiChannel })
    expect(answer.ok).toBe(true)
    await settle()
    return published.map((p) => p.body)
  }

  it('a change on the desk (its NRPN, one message at a time or all at once) becomes the state of that level or mute', async () => {
    // Ip3 -> Out2 (0x40, 0x5D) at the taper value of -10 dB (0x1f00).
    expect(await heard([0xb0, 99, 0x40, 0xb0, 98, 0x5d, 0xb0, 6, 0x3e, 0xb0, 38, 0x00])).toEqual([{ device: 'desk', key: 'level.3.2', value: -10 }])
    // Running status, and a clock byte in between.
    expect(await heard([0xb0, 99, 0x40, 98, 0x04, 0xf8, 6, 0x00, 38, 0x00])).toEqual([{ device: 'desk', key: 'level.5.main', value: -200 }])
    expect(await heard([0xb0, 99, 0x00, 0xb0, 98, 0x44, 0xb0, 6, 0x00, 0xb0, 38, 0x01])).toEqual([{ device: 'desk', key: 'mute.main', value: true }])
    expect(await heard([0xb0, 99, 0x00, 0xb0, 98, 0x02, 0xb0, 6, 0x00, 0xb0, 38, 0x00])).toEqual([{ device: 'desk', key: 'mute.3', value: false }])
  })

  it('split over several calls, on another channel than the device\'s, or an address with no field: what it says is right, or nothing', async () => {
    published.length = 0
    await methods.call('cq18t-mixer', 'midiIn', { device: 'split', data: [0xb0, 99, 0x40, 0xb0, 98, 0x00], midiChannel: 1 })
    expect(await heard([])).toEqual([])
    published.length = 0
    await methods.call('cq18t-mixer', 'midiIn', { device: 'split', data: [0xb0, 6, 0x3100 >> 7, 0xb0, 38, 0x3100 & 0x7f], midiChannel: 1 })
    await settle()
    expect(published.map((p) => p.body)).toEqual([{ device: 'split', key: 'level.1.main', value: 0 }])
    expect(await heard([0xb1, 99, 0x00, 0xb1, 98, 0x44, 0xb1, 6, 0x00, 0xb1, 38, 0x01])).toEqual([])
    // A pan (0x50, ...) is no `mixer` field.
    expect(await heard([0xb0, 99, 0x50, 0xb0, 98, 0x00, 0xb0, 6, 0x20, 0xb0, 38, 0x00])).toEqual([])
  })

  it('what StageBoard sends is the state at once - the desk does not echo it', async () => {
    published.length = 0
    await send('mixer.setLevel', { channel: 4, mix: 2, db: -6 }, 1, 'desk')
    await send('mixer.setMute', { channel: 'main', muted: true }, 1, 'desk')
    await settle()
    expect(published.map((p) => p.body)).toEqual([
      { device: 'desk', key: 'level.4.2', value: -6 },
      { device: 'desk', key: 'mute.main', value: true },
    ])
  })

  it('connected: a Get for every level and mute of the vocabulary, nothing set', async () => {
    const sent: number[] = []
    const answer = await methods.call('cq18t-mixer', 'connected', { device: 'desk', midiChannel: 1 }, { midi: { send: (bytes) => void sent.push(...bytes), sendAndWait: async () => null } })
    expect(answer).toMatchObject({ ok: true, body: { status: 'ok', data: { asked: 1 + 16 * 8 } } })
    // 129 Gets of 9 bytes: CC99, CC98, CC96 0x7F - never a data entry (CC6/CC38).
    expect(sent).toHaveLength(129 * 9)
    for (let i = 0; i < sent.length; i += 9) expect([sent[i + 1], sent[i + 4], sent[i + 6], sent[i + 7], sent[i + 8]]).toEqual([99, 98, 0xb0, 96, 0x7f])
  })
})
