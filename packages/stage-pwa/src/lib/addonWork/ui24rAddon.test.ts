import { describe, expect, it } from 'vitest'
import { inProcessAddonMethods } from './inProcessWorker'

/** The Ui24R's add-on (addons/soundcraft-ui24r): its real work script, in-process; what it sends into the connection is recorded. */
const methods = inProcessAddonMethods()
const published: unknown[] = []
methods.onState((_id, body) => void published.push(body))
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
async function call(method: string, body: Record<string, unknown>, connected = true) {
  const sent: string[] = []
  published.length = 0
  const answer = await methods.call('soundcraft-ui24r', method, { device: 'desk', ...body }, { socket: { send: (text) => (connected ? (sent.push(text), true) : false) } })
  if (!answer.ok) throw new Error(answer.error.message)
  await settle()
  return { result: answer.body as { status: string; message?: string; data?: unknown }, sent, published: [...published] }
}
const event = (type: string, payload?: Record<string, unknown>, connected = true) => call('event', { type, ...(payload ? { payload } : {}) }, connected)

// The desk's fader taper at reference points (fmalcher/soundcraft-ui via the emulator's curves.py) - the values the old translator was checked with.
const TAPER: [number, number][] = [
  [-60, 0.05882352941],
  [-20, 0.37650583661],
  [-6, 0.61272849746],
  [0, 0.76470588235],
  [6, 0.91653908203],
  [10, 1.0],
]

describe('the Ui24R is its add-on and implements `mixer` (architecture review point 2, step 2b)', () => {
  it.each(TAPER)('a level of %d dB on main is the fader position on the desk\'s own taper', async (db, position) => {
    const { result, sent } = await event('mixer.setLevel', { channel: 3, mix: 'main', db })
    expect(result.status).toBe('ok')
    expect(sent).toHaveLength(1)
    const [, path, value] = sent[0]!.split('^')
    expect(sent[0]!.startsWith('3:::SETD^')).toBe(true)
    expect(path).toBe('i.2.mix')
    expect(Number(value)).toBeCloseTo(position, 8)
  })

  it('a level on an aux, a mute - and what it sends is the state at once', async () => {
    const level = await event('mixer.setLevel', { channel: 5, mix: 2, db: 0 })
    expect(level.sent[0]!.startsWith('3:::SETD^i.4.aux.1.value^0.764705')).toBe(true)
    expect(level.published).toEqual([{ device: 'desk', key: 'level.5.2', value: 0 }])
    expect(await event('mixer.setMute', { channel: 7, muted: true })).toMatchObject({ sent: ['3:::SETD^i.6.mute^1'], published: [{ device: 'desk', key: 'mute.7', value: true }] })
  })

  it('says what it cannot do, and sends nothing: a channel or aux out of range, main mute, no connection', async () => {
    expect(await event('mixer.setLevel', { channel: 25, mix: 'main', db: 0 })).toMatchObject({ result: { status: 'error' }, sent: [] })
    expect(await event('mixer.setLevel', { channel: 1, mix: 11, db: 0 })).toMatchObject({ result: { status: 'error' }, sent: [] })
    expect(await event('mixer.setMute', { channel: 'main', muted: true })).toMatchObject({ result: { status: 'error', message: expect.stringContaining('Main') }, sent: [] })
    expect((await event('mixer.setLevel', { channel: 1, mix: 'main', db: 0 }, false)).result).toMatchObject({ status: 'error', message: expect.stringContaining('nicht verbunden') })
  })

  it('what the desk sends becomes the mixer state - its first dump and every echo; a heartbeat is answered, other lines ignored', async () => {
    const heard = await call('wsIn', { frames: ['1::', '3:::SETS^model^ui24\nSETD^i.0.mix^0.764706\nSETD^i.0.aux.2.value^0\nSETD^i.3.mute^1\nSETD^m.mix^0.5\nSETD^i.30.mix^1', '2::', '3:::VU2^AAAA'] })
    expect(heard.sent).toEqual(['2::'])
    expect(heard.published).toEqual([
      { device: 'desk', key: 'level.1.main', value: 0 },
      { device: 'desk', key: 'level.1.3', value: -200 },
      { device: 'desk', key: 'mute.4', value: true },
    ])
    // "Testen" sends nothing: it names the model the desk said in its dump.
    expect(await event('test')).toMatchObject({ result: { status: 'ok', message: 'Verbunden: ui24' }, sent: [] })
  })

  it('tick keeps the connection alive with ALIVE', async () => {
    expect((await call('tick', {})).sent).toEqual(['3:::ALIVE'])
  })
})
