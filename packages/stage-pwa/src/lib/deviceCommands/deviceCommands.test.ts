import { describe, expect, it, vi } from 'vitest'

// The translators (imported only for their capability strings) construct a PouchDB on import.
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const { commandsFor, describeCue, fieldAnswered, fieldOptions, payloadFromAnswers } = await import('./index')
const { CQ18T_CAPABILITY } = await import('../midiDeviceProtocols')
const UI24R_CAPABILITY = 'ui24r-control'
const { KEMPER_CAPABILITY, MG30_CAPABILITY, RC500_CAPABILITY } = await import('../midiDeviceProtocols')

describe('commandsFor', () => {
  it('knows every device type that has a translator', () => {
    for (const capability of [KEMPER_CAPABILITY, RC500_CAPABILITY, MG30_CAPABILITY, CQ18T_CAPABILITY, UI24R_CAPABILITY, 'click-track']) {
      expect(commandsFor(capability).length).toBeGreaterThan(0)
    }
    expect(commandsFor('lighting')).toEqual([])
  })

  it('a device whose add-on implements `mixer` takes the mixer commands - the CQ-18T has no second spelling of them', () => {
    expect(commandsFor(CQ18T_CAPABILITY).map((c) => c.type)).toEqual(['mixer.setLevel', 'mixer.setMute'])
    expect(commandsFor('mixer').map((c) => c.type)).toEqual(['mixer.setLevel', 'mixer.setMute'])
    expect(commandsFor(KEMPER_CAPABILITY).some((c) => c.type.startsWith('mixer.'))).toBe(false)
  })
})

describe('describeCue', () => {
  it('reads a cue in words, falling back to its raw type', () => {
    expect(describeCue({ type: 'kemper.selectRig', payload: { performance: 11, slot: 3 } }, KEMPER_CAPABILITY)).toBe('Performance 12, Slot 3')
    expect(describeCue({ type: 'mg30.setKnob', payload: { cc: 24, value: 70 } }, MG30_CAPABILITY)).toBe('Amp – Regler 3 = 70')
    expect(describeCue({ type: 'mg30.selectPatch', payload: { program: 5 } }, MG30_CAPABILITY)).toBe('Patch 02B')
    expect(describeCue({ type: 'mixer.setMute', payload: { channel: 'main', muted: true } }, CQ18T_CAPABILITY)).toBe('Main stumm')
    expect(describeCue({ type: 'mixer.setLevel', payload: { channel: 5, mix: 3, db: -6 } }, CQ18T_CAPABILITY)).toBe('Kanal 5 → Aux 3: -6 dB')
    expect(describeCue({ type: 'custom.thing' }, 'lighting')).toBe('custom.thing')
  })
})

describe('payloadFromAnswers', () => {
  const rig = commandsFor(KEMPER_CAPABILITY).find((c) => c.type === 'kemper.selectRig')!
  const mute = commandsFor(CQ18T_CAPABILITY).find((c) => c.type === 'mixer.setMute')!
  const level = commandsFor(CQ18T_CAPABILITY).find((c) => c.type === 'mixer.setLevel')!

  it('turns the answers into the payload the translator expects', () => {
    expect(payloadFromAnswers(rig.fields, { performance: '11', slot: '3' })).toEqual({ payload: { performance: 11, slot: 3 } })
    expect(payloadFromAnswers(mute.fields, { channel: 'main', muted: 'true' })).toEqual({ payload: { channel: 'main', muted: true } })
    expect(payloadFromAnswers(mute.fields, { channel: '4', muted: 'false' })).toEqual({ payload: { channel: 4, muted: false } })
    expect(payloadFromAnswers(level.fields, { channel: '2', mix: '3', db: '-6,5' })).toEqual({ payload: { channel: 2, mix: 3, db: -6.5 } })
    expect(payloadFromAnswers(level.fields, { channel: '2', mix: 'main', db: '0' })).toEqual({ payload: { channel: 2, mix: 'main', db: 0 } })
  })

  it('names the field that does not fit', () => {
    expect(payloadFromAnswers(rig.fields, { performance: '11', slot: '7' })).toEqual({ error: 'Slot: ganze Zahl von 1 bis 5.' })
    expect(payloadFromAnswers(rig.fields, { performance: '200', slot: '1' })).toEqual({ error: 'Performance: bitte auswählen.' })
    expect(payloadFromAnswers(level.fields, { channel: '2', mix: 'main', db: 'laut' })).toEqual({ error: 'Pegel: eine Zahl in dB.' })
  })
})

describe('MG-30 in the musician\'s terms', () => {
  const [patch, knob] = commandsFor(MG30_CAPABILITY)
  it('lists the patches by their names 01A-32D', () => {
    const options = (patch!.fields[0] as { options: { value: number; label: string }[] }).options
    expect(options.length).toBe(128)
    expect([options[0], options[1], options[4], options[127]]).toEqual([{ value: 0, label: '01A' }, { value: 1, label: '01B' }, { value: 4, label: '02A' }, { value: 127, label: '32D' }])
  })
  it('names every knob by block and position, compressor knob 4 on CC 90 included, CC 16 not', () => {
    const options = (knob!.fields[0] as { options: { value: number; label: string }[] }).options
    expect(options.find((o) => o.value === 90)?.label).toBe('Kompressor – Regler 4')
    expect(options.find((o) => o.value === 22)?.label).toBe('Amp – Regler 1')
    expect(options.find((o) => o.value === 56)?.label).toBe('Delay – Regler 5')
    expect(options.some((o) => o.value === 16)).toBe(false)
  })
})

describe('Kemper: switch off too (Marco, 2026-10-18)', () => {
  it('describes stomp on/off and the tuner', async () => {
    const { describeCue } = await import('./index')
    expect(describeCue({ type: 'kemper.stomp', payload: { stomp: 'DELAY' } }, 'kemper-control')).toBe('Stomp DELAY an')
    expect(describeCue({ type: 'kemper.stomp', payload: { stomp: 'DELAY', off: true } }, 'kemper-control')).toBe('Stomp DELAY aus')
    expect(describeCue({ type: 'kemper.tuner', payload: { off: true } }, 'kemper-control')).toBe('Tuner aus')
  })
})

describe('OSC commands (#484)', () => {
  const [send] = commandsFor('osc')

  it('take an address and optional values as text', () => {
    expect(send!.type).toBe('osc.send')
    expect(payloadFromAnswers(send!.fields, { address: '/cue/12/go', args: ' 1 0.5 "Intro" ' })).toEqual({ payload: { address: '/cue/12/go', args: '1 0.5 "Intro"' } })
    expect(payloadFromAnswers(send!.fields, { address: '/scene/3' })).toEqual({ payload: { address: '/scene/3' } })
    expect(payloadFromAnswers(send!.fields, { address: 'cue 12' })).toEqual({ error: 'Adresse: beginnt mit „/“, ohne Leerzeichen.' })
    expect(payloadFromAnswers(send!.fields, { address: '' })).toEqual({ error: 'Adresse: bitte ausfüllen.' })
  })

  it('a text field is answered when filled - or when it may stay empty', () => {
    expect(fieldAnswered(send!.fields[0]!, '')).toBe(false)
    expect(fieldAnswered(send!.fields[1]!, '')).toBe(true)
    expect(fieldOptions(send!.fields[0]!)).toEqual([])
  })

  it('reads as address and values on the cue marker', () => {
    expect(describeCue({ type: 'osc.send', payload: { address: '/cue/12/go', args: '1' } }, 'osc')).toBe('/cue/12/go 1')
    expect(describeCue({ type: 'osc.send', payload: { address: '/blackout' } }, 'osc')).toBe('/blackout')
  })
})

describe('cue commands come from the add-on\'s manifest (contributes.commands, 2026-12-01)', () => {
  it('OSC: the address is checked by the manifest\'s pattern, the optional values may stay empty', () => {
    const [send] = commandsFor('osc')
    expect(send!.type).toBe('osc.send')
    expect(payloadFromAnswers(send!.fields, { address: '/cue/12/go', args: '' })).toEqual({ payload: { address: '/cue/12/go' } })
    expect(payloadFromAnswers(send!.fields, { address: 'cue 12' })).toEqual({ error: 'Adresse: beginnt mit „/“, ohne Leerzeichen.' })
    expect(describeCue({ type: 'osc.send', payload: { address: '/cue/12/go', args: '1' } }, 'osc')).toBe('/cue/12/go 1')
    expect(describeCue({ type: 'osc.send', payload: { address: '/go' } }, 'osc')).toBe('/go')
  })

  it('texts follow the language; a Kemper stomp reads "an"/"aus" and its tail', async () => {
    const i18n = (await import('../../i18n')).default
    expect(describeCue({ type: 'kemper.stomp', payload: { stomp: 'DELAY', off: true, tail: true } }, KEMPER_CAPABILITY)).toBe('Stomp DELAY aus (Tail)')
    await i18n.changeLanguage('en')
    try {
      expect(commandsFor(KEMPER_CAPABILITY)[0]!.label).toBe('Select rig')
      expect(describeCue({ type: 'kemper.stomp', payload: { stomp: 'A', off: false } }, KEMPER_CAPABILITY)).toBe('Stomp A on')
      expect(describeCue({ type: 'mg30.setKnob', payload: { cc: 24, value: 70 } }, MG30_CAPABILITY)).toBe('Amp – knob 3 = 70')
    } finally {
      await i18n.changeLanguage('de')
    }
  })

  it('an add-on from a repository brings its commands with its manifest - nothing in the core', async () => {
    const { useAddonRegistry } = await import('../addonUi/addonRegistry')
    const { BUILTIN_ADDONS, addonFromManifest } = await import('../addonUi/builtinAddons')
    const pedal = addonFromManifest(
      { id: 'my-pedal', name: 'My Pedal', version: '1.0.0', runtime: 'device', capabilities: ['my-pedal-control'], transports: [], hardwareIds: [], contributes: { commands: { 'pedal.bank': { label: 'Bank', fields: [{ key: 'bank', label: 'Bank', kind: 'int', min: 1, max: 8 }], describe: 'Bank {bank}', stateKey: 'bank' } } } as never },
      '',
      '',
    )
    useAddonRegistry.setState({ addons: [...BUILTIN_ADDONS, pedal], versions: {} })
    try {
      const [bank] = commandsFor('my-pedal-control')
      expect(bank!.type).toBe('pedal.bank')
      expect(bank!.describe({ bank: 3 })).toBe('Bank 3')
      expect(bank!.stateKey!({ bank: 3 })).toBe('bank')
    } finally {
      useAddonRegistry.setState({ addons: BUILTIN_ADDONS, versions: {} })
    }
  })
})
