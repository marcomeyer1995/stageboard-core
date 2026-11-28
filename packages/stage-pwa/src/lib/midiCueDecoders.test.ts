import { describe, expect, it } from 'vitest'
import { canDecodeCapability, createMidiDecoder } from './midiCueDecoders'
import { KEMPER_CAPABILITY, KEMPER_CC, KEMPER_STOMP_CC, MG30_CAPABILITY, RC500_CAPABILITY } from './midiDeviceProtocols'
import { inProcessAddonMethods } from './addonWork/inProcessWorker'

/** The devices' add-ons read MIDI back (`decode`): their real work scripts, in-process. */
const methods = inProcessAddonMethods()
const M = async () => methods

const CC = (channel: number, cc: number, value: number) => [0xb0 | channel, cc, value]
const PC = (channel: number, program: number) => [0xc0 | channel, program]

describe('Kemper decoder', () => {
  it('turns a performance preselect plus a slot press into one rig change', async () => {
    const decoder = createMidiDecoder(KEMPER_CAPABILITY, 0, M)!
    expect(await decoder.decode(CC(0, KEMPER_CC.performancePreselect, 12))).toBeNull() // half a rig change
    expect(await decoder.decode(CC(0, KEMPER_CC.slot[2], 127))).toEqual({
      type: 'kemper.selectRig',
      payload: { performance: 12, slot: 3 },
    })
  })

  it('remembers the performance for later slot changes, and ignores a slot with none known', async () => {
    const decoder = createMidiDecoder(KEMPER_CAPABILITY, null, M)!
    expect(await decoder.decode(CC(0, KEMPER_CC.slot[0], 127))).toBeNull()
    await decoder.decode(CC(0, KEMPER_CC.performancePreselect, 4))
    await decoder.decode(CC(0, KEMPER_CC.slot[0], 127))
    expect(await decoder.decode(CC(0, KEMPER_CC.slot[4], 127))).toEqual({
      type: 'kemper.selectRig',
      payload: { performance: 4, slot: 5 },
    })
  })

  it('reads stomp presses, with the tail variants', async () => {
    const decoder = createMidiDecoder(KEMPER_CAPABILITY, 0, M)!
    expect(await decoder.decode(CC(0, KEMPER_STOMP_CC.A, 127))).toEqual({ type: 'kemper.stomp', payload: { stomp: 'A' } })
    expect(await decoder.decode(CC(0, 27, 127))).toEqual({ type: 'kemper.stomp', payload: { stomp: 'DELAY', tail: true } })
  })

  it('records a stomp switched off (value 0) as "aus", and the tuner (Marco, 2026-10-18)', async () => {
    const decoder = createMidiDecoder(KEMPER_CAPABILITY, 0, M)!
    expect(await decoder.decode(CC(0, KEMPER_STOMP_CC.A, 0))).toEqual({ type: 'kemper.stomp', payload: { stomp: 'A', off: true } })
    expect(await decoder.decode(CC(0, 31, 127))).toEqual({ type: 'kemper.tuner', payload: {} })
    expect(await decoder.decode(CC(0, 31, 0))).toEqual({ type: 'kemper.tuner', payload: { off: true } })
  })
})

describe('RC-500 decoder', () => {
  it('maps Program Change to the 1-based memory', async () => {
    const decoder = createMidiDecoder(RC500_CAPABILITY, 0, M)!
    expect(await decoder.decode(PC(0, 0))).toEqual({ type: 'rc500.selectMemory', payload: { memory: 1 } })
    expect(await decoder.decode(PC(0, 98))).toEqual({ type: 'rc500.selectMemory', payload: { memory: 99 } })
  })

  it('ignores a program beyond the 99 memories and any CC (its CCs are per-memory assignments)', async () => {
    const decoder = createMidiDecoder(RC500_CAPABILITY, 0, M)!
    expect(await decoder.decode(PC(0, 99))).toBeNull()
    expect(await decoder.decode(CC(0, 20, 127))).toBeNull()
  })
})

describe('MG-30 decoder', () => {
  it('maps Program Change to a patch and a knob CC to setKnob', async () => {
    const decoder = createMidiDecoder(MG30_CAPABILITY, 0, M)!
    expect(await decoder.decode(PC(0, 7))).toEqual({ type: 'mg30.selectPatch', payload: { program: 7 } })
    expect(await decoder.decode(CC(0, 30, 64))).toEqual({ type: 'mg30.setKnob', payload: { cc: 30, value: 64 } })
  })

  it('ignores CCs outside the knob range', async () => {
    expect(await createMidiDecoder(MG30_CAPABILITY, 0, M)!.decode(CC(0, 5, 64))).toBeNull()
    expect(await createMidiDecoder(MG30_CAPABILITY, 0, M)!.decode(CC(0, 75, 64))).toBeNull()
  })
})

describe('shared rules', () => {
  it('only reads the configured channel, or every channel when none is set', async () => {
    expect(await createMidiDecoder(RC500_CAPABILITY, 2, M)!.decode(PC(0, 5))).toBeNull()
    expect(await createMidiDecoder(RC500_CAPABILITY, 2, M)!.decode(PC(2, 5))).not.toBeNull()
    expect(await createMidiDecoder(RC500_CAPABILITY, null, M)!.decode(PC(9, 5))).not.toBeNull()
  })

  it('never turns system messages (clock, active sensing, SysEx) into cues', async () => {
    const decoder = createMidiDecoder(MG30_CAPABILITY, null, M)!
    expect(await decoder.decode([0xf8])).toBeNull()
    expect(await decoder.decode([0xfe])).toBeNull()
    expect(await decoder.decode([0xf0, 0x43, 0x58, 0x10, 0xf7])).toBeNull()
    expect(await decoder.decode([])).toBeNull()
  })

  it('offers only capabilities that have a decoder', async () => {
    expect(canDecodeCapability(KEMPER_CAPABILITY)).toBe(true)
    expect(canDecodeCapability('cq18t-control')).toBe(false)
    expect(createMidiDecoder('cq18t-control', 0, M)).toBeNull()
  })
})
