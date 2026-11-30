import { describe, expect, it } from 'vitest'
import { inProcessAddonMethods } from './inProcessWorker'

/** The test add-ons (addons/mock-mixer, addons/mock-lighting): their real work scripts, in-process. */
const methods = inProcessAddonMethods()
const published: unknown[] = []
methods.onState((_id, body) => void published.push(body))
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
async function event(addon: string, type: string, payload?: Record<string, unknown>) {
  published.length = 0
  const answer = await methods.call(addon, 'event', { type, ...(payload ? { payload } : {}), device: 'd1' })
  if (!answer.ok) throw new Error(answer.error.message)
  await settle()
  return { result: answer.body as { status: string }, published: [...published] }
}

describe('the mock mixer implements `mixer` - a desk that is not there', () => {
  it('a level and a mute become its state, as a real desk\'s would', async () => {
    expect(await event('mock-mixer', 'mixer.setLevel', { channel: 3, mix: 2, db: -6 })).toEqual({ result: { status: 'ok', data: { channel: 3, mix: 2, db: -6 } }, published: [{ device: 'd1', key: 'level.3.2', value: -6 }] })
    expect((await event('mock-mixer', 'mixer.setMute', { channel: 'main', muted: true })).published).toEqual([{ device: 'd1', key: 'mute.main', value: true }])
  })

  it('refuses what is no mixer event or not valid - and publishes nothing', async () => {
    expect(await event('mock-mixer', 'mixer.setLevel', { channel: 0, mix: 'main', db: 0 })).toMatchObject({ result: { status: 'error' }, published: [] })
    expect(await event('mock-mixer', 'set_volume', { channel: 'Band', volume: 9 })).toMatchObject({ result: { status: 'error' }, published: [] })
    expect((await event('mock-mixer', 'test')).result).toEqual({ status: 'ok' })
  })
})

describe('the mock lighting implements `lighting` and takes show cues', () => {
  it('a scene, the calibration flash and an ad-hoc cue become its state', async () => {
    expect((await event('mock-lighting', 'lighting.scene', { scene: 'chase' })).published).toEqual([{ device: 'd1', key: 'scene', value: 'chase' }])
    expect((await event('mock-lighting', 'calibration.flash')).published).toEqual([{ device: 'd1', key: 'scene', value: 'full' }])
    expect((await event('mock-lighting', 'strobe')).published).toEqual([{ device: 'd1', key: 'lastCue', value: 'strobe' }])
    expect((await event('mock-lighting', 'lighting.scene', {})).result).toMatchObject({ status: 'error' })
  })
})
